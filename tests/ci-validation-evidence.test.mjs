import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { findEvidence, validContext, validRunMetadata, successfulJobs, successfulRun } from '../scripts/ci-validation-evidence.mjs'

const now = Date.parse('2027-01-02T12:00:00Z')
const sha = 'a'.repeat(64)
const repository = { id: 1486887807, full_name: 'Sander-HST/kerkrader' }
const context = { repository: repository.full_name, repositoryId: String(repository.id), sha, ref: 'refs/heads/release/0.2', token: 'test-token' }
const run = (overrides = {}) => ({
	id: 42, run_attempt: 1, workflow_id: 7, path: '.github/workflows/validate.yml',
	event: 'push', head_sha: sha, head_branch: 'main', repository, head_repository: repository,
	status: 'completed', conclusion: 'success',
	created_at: '2027-01-01T10:00:00Z', updated_at: '2027-01-01T11:00:00Z', ...overrides
})
const job = (id, name, marker) => {
	const steps = ['Set up job', 'Run full validation']
	if (name === 'app') steps.push('Upload Playwright failure results')
	steps.push(marker)
	return {
		id, name, status: 'completed', conclusion: 'success',
		steps: [
			...steps.map((stepName, index) => ({
				name: stepName, number: index + 1, status: 'completed',
				conclusion: stepName === 'Upload Playwright failure results' ? 'skipped' : 'success'
			})),
			{ name: 'Post Run actions/checkout@v4', number: 50, status: 'completed', conclusion: 'success' },
			{ name: 'Complete job', number: 51, status: 'completed', conclusion: 'success' }
		]
	}
}
const jobs = () => [
	job(1, 'app', 'Full app validation complete'),
	job(2, 'terraform', 'Full Terraform validation complete')
]

function fixture(options = {}) {
	const state = {
		runs: [run()], jobs: jobs(), repository, workflow: { id: 7, path: '.github/workflows/validate.yml', state: 'active' },
		requests: [], ...options
	}
	const fetch = async (input, init) => {
		const url = new URL(input)
		assert.equal(url.origin, 'https://api.github.com')
		assert.equal(init.headers.authorization, 'Bearer ' + context.token)
		state.requests.push(url)
		if (state.fail?.(url, state)) throw new Error('test-token must never be logged')
		if (state.httpError?.(url)) return { ok: false }
		let data
		if (url.pathname === '/repos/Sander-HST/kerkrader') data = state.repository
		else if (url.pathname.endsWith('/actions/workflows/validate.yml')) data = state.workflow
		else if (url.pathname.endsWith('/actions/workflows/7/runs')) {
			const list = url.searchParams.get('status') === 'completed' ? state.runs.filter(item => item.status === 'completed') : state.runs
			const page = Number(url.searchParams.get('page'))
			data = { total_count: list.length, workflow_runs: list.slice((page - 1) * 100, page * 100) }
		} else if (/\/actions\/runs\/42\/attempts\/\d+\/jobs$/.test(url.pathname)) {
			const page = Number(url.searchParams.get('page'))
			data = { total_count: state.jobs.length, jobs: state.jobs.slice((page - 1) * 100, page * 100) }
		} else if (url.pathname.endsWith('/actions/runs/42')) data = state.detail ?? state.runs.find(item => item.id === 42)
		else throw new Error('unexpected request')
		if (state.transform) data = state.transform(url, structuredClone(data), state)
		return { ok: true, json: async () => data }
	}
	return { state, fetch }
}

async function lookup(options = {}, ctx = context) {
	const mock = fixture(options)
	return { result: await findEvidence(ctx, { fetch: mock.fetch, now }), ...mock }
}

test('accepts a trusted successful push and queries completed and all statuses', async () => {
	for (const branch of ['main', 'release/0.2']) {
		const { result, state } = await lookup({ runs: [run({ head_branch: branch })] })
		assert.equal(result.reuse, true)
		const queries = state.requests.filter(url => url.pathname.endsWith('/workflows/7/runs'))
		assert.equal(queries.length, 3)
		assert.ok(queries.every(url => url.searchParams.get('head_sha') === sha && url.searchParams.get('event') === 'push'))
		assert.ok(queries.some(url => url.searchParams.get('status') === 'completed'))
		assert.ok(state.requests.some(url => url.pathname.endsWith('/runs/42/attempts/1/jobs')))
	}
})

test('validates canonical context and complete sha', () => {
	assert.equal(validContext(context), true)
	assert.equal(validContext({ ...context, sha: 'b'.repeat(40) }), true)
	for (const changes of [
		{ repository: 'other/kerkrader' }, { repositoryId: '1' }, { sha: 'a'.repeat(63) },
		{ sha: 'G'.repeat(64) }, { ref: 'refs/pull/1/merge' }, { ref: 'refs/heads/release/0.2.5' },
		{ ref: 'refs/heads/release/00.2' }
	]) assert.equal(validContext({ ...context, ...changes }), false)
})

test('rejects mismatched and malformed run identity', async () => {
	for (const overrides of [
		{ head_sha: 'b'.repeat(64) }, { event: 'pull_request' }, { event: 'workflow_dispatch' },
		{ workflow_id: 8 }, { path: '.github/workflows/other.yml' }, { repository: { ...repository, id: 1 } },
		{ head_repository: { ...repository, id: 1 } }, { run_attempt: 0 }, { run_attempt: null },
		{ id: null }, { created_at: 'invalid' }, { updated_at: null }
	]) {
		const altered = run(overrides)
		assert.equal(validRunMetadata(altered, 7, sha), false)
		assert.equal((await lookup({ runs: [altered] })).result.reuse, false)
	}
	assert.equal((await lookup({ runs: [run({ head_branch: 'release/0.3' })] })).result.reuse, false)
	assert.equal((await lookup({ repository: { ...repository, id: 1 } })).result.reuse, false)
	assert.equal((await lookup({ workflow: { id: 7, path: '.github/workflows/other.yml', state: 'active' } })).result.reuse, false)
})

test('rejects stale, future, incomplete and unsuccessful runs', async () => {
	for (const overrides of [
		{ status: 'in_progress', conclusion: null }, { status: 'queued', conclusion: null },
		{ conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' },
		{ created_at: '2026-11-01T10:00:00Z' }, { updated_at: '2027-01-03T10:00:00Z' }
	]) assert.equal((await lookup({ runs: [run(overrides)] })).result.reuse, false)
	assert.equal(successfulRun(run(), now), true)
	assert.equal(successfulRun(run({ created_at: '2026-12-03T12:00:00Z' }), now), true)
	assert.equal(successfulRun(run({ created_at: '2026-12-03T11:59:59Z' }), now), false)
})

test('latest matching run or attempt must be successful and unambiguous', async () => {
	for (const overrides of [
		{ status: 'in_progress', conclusion: null }, { conclusion: 'failure' }, { conclusion: 'cancelled' }
	]) {
		const newer = run({ id: 43, created_at: '2027-01-02T10:00:00Z', updated_at: '2027-01-02T11:00:00Z', ...overrides })
		assert.equal((await lookup({ runs: [run(), newer] })).result.reuse, false)
	}
	assert.equal((await lookup({ runs: [run(), run({ id: 43 })] })).result.reuse, false)
	assert.equal((await lookup({ detail: run({ run_attempt: 2, conclusion: 'failure' }) })).result.reuse, false)
	assert.equal((await lookup({ detail: run({ run_attempt: 2, status: 'in_progress', conclusion: null }) })).result.reuse, false)
	const oldRerun = run({ id: 43, run_attempt: 2, created_at: '2026-12-31T10:00:00Z', updated_at: '2027-01-02T11:00:00Z', conclusion: 'failure' })
	assert.equal((await lookup({ runs: [run(), oldRerun] })).result.reuse, false)
	const currentAttempt = await lookup({ runs: [run({ run_attempt: 2 })] })
	assert.equal(currentAttempt.result.reuse, true)
	assert.ok(currentAttempt.state.requests.some(url => url.pathname.endsWith('/runs/42/attempts/2/jobs')))
})

test('requires exactly one successful job and full marker for each mandatory job', async () => {
	const modifyApp = fn => {
		const entries = jobs()
		fn(entries[0].steps)
		return entries
	}
	const cases = [
		[], [jobs()[0]], [...jobs(), jobs()[0]],
		[jobs()[0], { ...jobs()[1], conclusion: 'failure' }],
		[{ ...jobs()[0], status: 'in_progress' }, jobs()[1]],
		[{ ...jobs()[0], steps: [] }, jobs()[1]],
		[{ ...jobs()[0], steps: null }, jobs()[1]],
		modifyApp(steps => { steps[3].conclusion = 'skipped' }),
		modifyApp(steps => { steps[3].conclusion = 'failure' }),
		modifyApp(steps => { steps[3].status = 'in_progress' }),
		modifyApp(steps => { steps.splice(3, 0, { ...steps[3] }) }),
		modifyApp(steps => { steps[1].conclusion = 'skipped' }),
		modifyApp(steps => { steps[1].conclusion = 'failure' }),
		modifyApp(steps => { steps.splice(1, 1) }),
		modifyApp(steps => { steps[1].number = null }),
		modifyApp(steps => { [steps[1].name, steps[3].name] = [steps[3].name, steps[1].name] }),
		modifyApp(steps => { steps[4].name = 'Another validation step' }),
		modifyApp(steps => { steps[4].conclusion = 'failure' }),
		modifyApp(steps => { steps[2].name = 'Some other skipped step' }),
		modifyApp(steps => { steps[0].name = 'Unknown setup' })
	]
	assert.equal(successfulJobs(jobs()), true)
	const defaultUpload = jobs()
	defaultUpload[0].steps[2].name = 'Run actions/upload-artifact@v4'
	assert.equal(successfulJobs(defaultUpload), true)
	for (const entries of cases) {
		assert.equal(successfulJobs(entries), false)
		assert.equal((await lookup({ jobs: entries })).result.reuse, false)
	}
})

test('paginates complete run and job listings, rejects truncation, duplicates and limits', async () => {
	const extraRuns = Array.from({ length: 100 }, (_, i) => run({
		id: 100 + i, head_branch: 'feature', created_at: '2026-12-31T10:00:00Z', updated_at: '2026-12-31T11:00:00Z'
	}))
	const extraJobs = Array.from({ length: 100 }, (_, i) => job(100 + i, `other-${i}`, 'other'))
	const { result, state } = await lookup({ runs: [run(), ...extraRuns], jobs: [...jobs(), ...extraJobs] })
	assert.equal(result.reuse, true)
	assert.ok(state.requests.some(url => url.pathname.endsWith('/jobs') && url.searchParams.get('page') === '2'))
	assert.ok(state.requests.some(url => url.pathname.endsWith('/runs') && url.searchParams.get('page') === '2'))
	for (const transform of [
		(url, data) => url.pathname.endsWith('/runs') ? { ...data, total_count: 1001 } : data,
		(url, data) => url.pathname.endsWith('/runs') ? { ...data, total_count: 2 } : data,
		(url, data) => url.pathname.endsWith('/jobs') ? { ...data, jobs: [data.jobs[0], data.jobs[0]] } : data,
		(url, data) => url.pathname.endsWith('/jobs') ? { total_count: '2', jobs: data.jobs } : data,
		(url, data) => url.pathname.endsWith('/runs') && url.searchParams.get('page') === '2' ? { ...data, total_count: 102 } : data
	]) assert.equal((await lookup({ runs: [run(), ...extraRuns], transform })).result.reuse, false)
})

test('API errors, changing snapshots, and malformed responses fall back safely', async () => {
	for (const fail of [
		url => url.pathname.endsWith('/validate.yml'),
		url => url.pathname.endsWith('/runs'),
		url => url.pathname.endsWith('/jobs'),
		url => url.pathname.endsWith('/runs/42')
	]) assert.equal((await lookup({ fail })).result.reuse, false)
	assert.equal((await lookup({ httpError: url => url.pathname.endsWith('/jobs') })).result.reuse, false)
	assert.equal((await lookup({ transform: (url, data) => url.pathname.endsWith('/runs') ? null : data })).result.reuse, false)
	const mismatch = await lookup({ transform: (url, data) => {
		if (url.pathname.endsWith('/runs') && url.searchParams.get('status') === 'completed') {
			data.workflow_runs = []
			data.total_count = 0
		}
		return data
	} })
	assert.equal(mismatch.result.reuse, false)
	let lists = 0
	const changing = await lookup({ transform: (url, data) => {
		if (url.pathname.endsWith('/workflows/7/runs') && ++lists === 3) {
			data.workflow_runs.push(run({ id: 43, status: 'in_progress', conclusion: null }))
			data.total_count++
		}
		return data
	} })
	assert.equal(changing.result.reuse, false)
	let details = 0
	const rerun = await lookup({ transform: (url, data) => {
		if (url.pathname.endsWith('/runs/42') && ++details === 2) data.run_attempt++
		return data
	} })
	assert.equal(rerun.result.reuse, false)
})

test('CLI emits explicit false on invalid context without exposing token', () => {
	const output = `.ci-evidence-test-${process.pid}`
	try {
		const result = spawnSync(process.execPath, ['scripts/ci-validation-evidence.mjs'], {
			encoding: 'utf8',
			env: { ...process.env, GITHUB_REPOSITORY: 'not-canonical', GITHUB_OUTPUT: output, GITHUB_TOKEN: 'test-token' }
		})
		assert.equal(result.status, 0)
		assert.equal(readFileSync(output, 'utf8'), 'reuse=false\n')
		assert.doesNotMatch(result.stdout + result.stderr, /test-token/)
	} finally {
		rmSync(output, { force: true })
	}
})
