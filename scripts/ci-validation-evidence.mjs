import { appendFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const REPOSITORY = 'Sander-HST/kerkrader'
const REPOSITORY_ID = 1486887807
const WORKFLOW_PATH = '.github/workflows/validate.yml'
const API = 'https://api.github.com'
const PAGE_SIZE = 100
const MAX_PAGES = 10
const MAX_AGE = 30 * 24 * 60 * 60 * 1000

const positiveInteger = value => Number.isSafeInteger(value) && value > 0
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ? Date.parse(value) : NaN
const sameRepository = repo => repo?.id === REPOSITORY_ID && repo?.full_name === REPOSITORY
const shaPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export function validContext({ repository, repositoryId, sha, ref }) {
	return repository === REPOSITORY
		&& repositoryId === String(REPOSITORY_ID)
		&& shaPattern.test(sha ?? '')
		&& /^refs\/heads\/release\/(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(ref ?? '')
}

export function validRunMetadata(run, workflowId, sha) {
	return positiveInteger(run?.id)
		&& positiveInteger(run.run_attempt)
		&& run.workflow_id === workflowId
		&& run.path === WORKFLOW_PATH
		&& run.event === 'push'
		&& run.head_sha === sha
		&& sameRepository(run.repository)
		&& sameRepository(run.head_repository)
		&& typeof run.head_branch === 'string'
		&& Number.isFinite(timestamp(run.created_at))
		&& Number.isFinite(timestamp(run.updated_at))
		&& timestamp(run.updated_at) >= timestamp(run.created_at)
		&& typeof run.status === 'string'
}

export function successfulRun(run, now) {
	const created = timestamp(run.created_at)
	const updated = timestamp(run.updated_at)
	return run.status === 'completed' && run.conclusion === 'success'
		&& created <= updated && updated <= now && now - created <= MAX_AGE
}

export function successfulJobs(jobs) {
	if (!Array.isArray(jobs)) return false
	for (const [name, marker] of [
		['app', 'Full app validation complete'],
		['terraform', 'Full Terraform validation complete']
	]) {
		const matches = jobs.filter(job => job?.name === name)
		if (matches.length !== 1) return false
		const job = matches[0]
		if (job.status !== 'completed' || job.conclusion !== 'success' || !Array.isArray(job.steps)) return false
		const steps = job.steps
		if (steps.length < 3 || steps[0]?.name !== 'Set up job') return false
		let foundMarker = false
		let skippedUpload = false
		let previousNumber = 0
		for (const step of steps) {
			if (typeof step?.name !== 'string' || !step.name || step.status !== 'completed'
				|| !positiveInteger(step.number) || step.number <= previousNumber) return false
			// Runner post steps can have a numbering gap; normal steps must be complete.
			if (!foundMarker && step.number !== previousNumber + 1) return false
			previousNumber = step.number
			if (foundMarker) {
				if (!(step.name.startsWith('Post ') || step.name === 'Complete job')
					|| !['success', 'skipped'].includes(step.conclusion)) return false
			} else if (step.name === marker) {
				if (step.number < 3 || step.conclusion !== 'success') return false
				foundMarker = true
			} else if (step.conclusion !== 'success') {
				const failureUpload = name === 'app'
					&& ['Upload Playwright failure results', 'Run actions/upload-artifact@v4'].includes(step.name)
				if (!failureUpload || skippedUpload || step.conclusion !== 'skipped') return false
				skippedUpload = true
			}
		}
		if (!foundMarker) return false
	}
	return true
}

// Reject incomplete or shifting lists instead of assuming a partial page is exhaustive.
async function pages(request, path, key) {
	let total
	const items = []
	const ids = new Set()
	for (let page = 1; page <= MAX_PAGES; page++) {
		const separator = path.includes('?') ? '&' : '?'
		const response = await request(`${path}${separator}per_page=${PAGE_SIZE}&page=${page}`)
		if (!response || !Number.isSafeInteger(response.total_count) || response.total_count < 0
			|| !Array.isArray(response[key]) || response[key].length > PAGE_SIZE
			|| (total !== undefined && response.total_count !== total)) throw new Error('incomplete pagination')
		total = response.total_count
		if (total > PAGE_SIZE * MAX_PAGES) throw new Error('pagination limit')
		const expected = Math.min(PAGE_SIZE, total - items.length)
		if (response[key].length !== expected) throw new Error('incomplete pagination')
		for (const item of response[key]) {
			if (!positiveInteger(item?.id) || ids.has(item.id)) throw new Error('ambiguous pagination')
			ids.add(item.id)
			items.push(item)
		}
		if (items.length === total) return items
	}
	throw new Error('pagination limit')
}

function sameRun(a, b) {
	return a.id === b?.id && a.run_attempt === b.run_attempt && a.status === b.status
		&& a.conclusion === b.conclusion && a.created_at === b.created_at && a.updated_at === b.updated_at
		&& a.head_branch === b.head_branch
}

export async function findEvidence(context, { fetch: fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
	try {
		if (!validContext(context) || typeof context.token !== 'string' || !context.token || !Number.isFinite(now)) {
			return { reuse: false, reason: 'invalid context' }
		}
		const request = async path => {
			const response = await fetchImpl(`${API}${path}`, {
				headers: {
					accept: 'application/vnd.github+json',
					authorization: 'Bearer ' + context.token,
					'x-github-api-version': '2022-11-28'
				},
				signal: AbortSignal.timeout(10000)
			})
			if (!response.ok) throw new Error('API error')
			return response.json()
		}
		const root = `/repos/${REPOSITORY}`
		const repository = await request(root)
		if (!sameRepository(repository)) throw new Error('repository mismatch')
		const workflow = await request(`${root}/actions/workflows/validate.yml`)
		if (!positiveInteger(workflow?.id) || workflow.path !== WORKFLOW_PATH || workflow.state !== 'active') throw new Error('workflow mismatch')
		const runsPath = `${root}/actions/workflows/${workflow.id}/runs?head_sha=${context.sha}&event=push`
		// The unfiltered listing is also required: completed-only would hide newer in-flight runs.
		const runs = await pages(request, runsPath, 'workflow_runs')
		const completed = await pages(request, `${runsPath}&status=completed`, 'workflow_runs')
		if (runs.some(run => !validRunMetadata(run, workflow.id, context.sha))
			|| completed.some(run => !validRunMetadata(run, workflow.id, context.sha) || run.status !== 'completed')) throw new Error('invalid run metadata')
		const completedRuns = runs.filter(run => run.status === 'completed')
		if (completedRuns.length !== completed.length
			|| completedRuns.some(run => !completed.some(other => sameRun(run, other)))) throw new Error('changing run list')
		const branch = context.ref.slice('refs/heads/'.length)
		const candidates = runs.filter(run => run.head_branch === 'main' || run.head_branch === branch)
		candidates.sort((a, b) => timestamp(b.created_at) - timestamp(a.created_at))
		const latest = candidates[0]
		if (!latest) return { reuse: false, reason: 'no matching push run' }
		if (candidates[1] && timestamp(latest.created_at) === timestamp(candidates[1].created_at)) throw new Error('ambiguous latest run')
		// An older run updated after this run began may have acquired a newer attempt.
		if (candidates.slice(1).some(run => timestamp(run.updated_at) >= timestamp(latest.created_at))) throw new Error('ambiguous attempt ordering')
		if (!successfulRun(latest, now)) return { reuse: false, reason: 'latest run not eligible' }
		const runPath = `${root}/actions/runs/${latest.id}`
		const current = await request(runPath)
		if (!validRunMetadata(current, workflow.id, context.sha) || !sameRun(latest, current) || !successfulRun(current, now)) throw new Error('run changed')
		const jobs = await pages(request, `${runPath}/attempts/${latest.run_attempt}/jobs`, 'jobs')
		if (!successfulJobs(jobs)) return { reuse: false, reason: 'missing successful full validation jobs' }
		const final = await request(runPath)
		if (!validRunMetadata(final, workflow.id, context.sha) || !sameRun(latest, final) || !successfulRun(final, now)) throw new Error('run changed')
		const finalRuns = await pages(request, runsPath, 'workflow_runs')
		if (finalRuns.length !== runs.length || finalRuns.some(run =>
			!validRunMetadata(run, workflow.id, context.sha) || !runs.some(previous => sameRun(previous, run)))) throw new Error('run list changed')
		return { reuse: true, reason: 'trusted full push validation' }
	} catch {
		return { reuse: false, reason: 'evidence lookup failed or was ambiguous' }
	}
}

async function main() {
	const result = await findEvidence({
		repository: process.env.GITHUB_REPOSITORY,
		repositoryId: process.env.GITHUB_REPOSITORY_ID,
		sha: process.env.GITHUB_SHA,
		ref: process.env.GITHUB_REF,
		token: process.env.GITHUB_TOKEN
	})
	console.log(`Validation evidence: ${result.reason}`)
	if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required')
	await appendFile(process.env.GITHUB_OUTPUT, `reuse=${result.reuse}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch(() => {
		console.error('Unable to write validation evidence output')
		process.exitCode = 1
	})
}
