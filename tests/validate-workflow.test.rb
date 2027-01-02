require "yaml"
require "shellwords"

root = File.expand_path("..", __dir__)
workflow = YAML.load_file(File.join(root, ".github/workflows/validate.yml"))

def check(condition, message)
  raise message unless condition
end

trigger = workflow["on"] || workflow[true]
check(trigger.is_a?(Hash), "workflow trigger mapping missing")
check(trigger.key?("workflow_call"), "workflow_call trigger missing")
check(trigger.key?("pull_request"), "pull_request trigger missing")
push = trigger.fetch("push")
branches = push.fetch("branches")
check(branches == ["main", "release/[0-9]+.[0-9]+"], "push branch glob must be numeric main/release only")
check(!push.key?("paths") && !push.key?("paths-ignore"), "push trigger must not use path filters")
check(!trigger.fetch("pull_request").is_a?(Hash) || (!trigger["pull_request"].key?("paths") && !trigger["pull_request"].key?("paths-ignore")),
  "pull_request trigger must not use path filters")

glob = branches.fetch(1)
numeric_release = /\Arelease\/[0-9]+\.[0-9]+\z/
check(numeric_release.match?("release/1.2"), "release/1.2 must match")
check(numeric_release.match?("release/12.34"), "release/12.34 must match")
check(!numeric_release.match?("release/1.2.3"), "three-component release must not match")
check(!numeric_release.match?("release/v1.2"), "alpha release prefix must not match")
check(!numeric_release.match?("release/alpha.beta"), "alpha release must not match")
check(glob == "release/[0-9]+.[0-9]+", "workflow branch glob must be the numeric two-component pattern")

concurrency = workflow.fetch("concurrency")
group = concurrency.fetch("group")
check(group.include?("validate-pr-{0}") && group.include?("github.event.pull_request.number"), "PR concurrency must be PR-isolated")
check(group.include?("validate-production-{0}-{1}") && group.include?("github.run_id") && group.include?("github.run_attempt"),
  "dispatched reusable/deployment validation needs a unique run and attempt group")
check(group.include?("validate-call-{0}-{1}") && group.include?("github.run_id") && group.include?("github.run_attempt"),
  "workflow_call needs a unique run and attempt group")
check(group.include?("validate-push-{0}") && group.include?("github.ref"), "push concurrency must isolate refs")
check(concurrency.fetch("cancel-in-progress") == "${{ github.event_name == 'pull_request' || github.event_name == 'push' }}",
  "PR and push runs may cancel; reusable/dispatched runs must not")

expected_group = "${{ github.event_name == 'pull_request' && format('validate-pr-{0}', github.event.pull_request.number) || github.event_name == 'workflow_dispatch' && format('validate-production-{0}-{1}', github.run_id, github.run_attempt) || github.event_name == 'workflow_call' && format('validate-call-{0}-{1}', github.run_id, github.run_attempt) || format('validate-push-{0}', github.ref) }}"
check(group == expected_group, "concurrency group derivation changed; update fixtures after review")
fixtures = [
  ["pull_request", 42, "refs/pull/42/merge", 100, 1, "validate-pr-42", true],
  ["pull_request", 43, "refs/pull/43/merge", 101, 1, "validate-pr-43", true],
  ["push", nil, "refs/heads/main", 102, 1, "validate-push-refs/heads/main", true],
  ["push", nil, "refs/heads/release/1.2", 103, 1, "validate-push-refs/heads/release/1.2", true],
  ["workflow_dispatch", nil, "refs/heads/release/1.2", 104, 1, "validate-production-104-1", false],
  ["workflow_dispatch", nil, "refs/heads/release/1.2", 104, 2, "validate-production-104-2", false],
  ["workflow_dispatch", nil, "refs/heads/release/1.2", 105, 1, "validate-production-105-1", false],
  ["workflow_call", nil, "refs/heads/release/1.2", 104, 1, "validate-call-104-1", false]
]
groups = fixtures.map do |event, pr, ref, run, attempt, expected, cancel|
  actual = case event
           when "pull_request" then "validate-pr-#{pr}"
           when "workflow_dispatch" then "validate-production-#{run}-#{attempt}"
           when "workflow_call" then "validate-call-#{run}-#{attempt}"
           else "validate-push-#{ref}"
           end
  check(actual == expected, "#{event}: wrong derived group")
  check((event == "pull_request" || event == "push") == cancel, "#{event}: wrong cancellation")
  actual
end
check(groups.uniq == groups, "different PRs, refs, deployments, and attempts must not share a group")

jobs = workflow.fetch("jobs")
check(jobs.key?("app") && jobs.key?("terraform"), "app and terraform full-validation jobs required")
check(!jobs.key?("classify"), "unsafe docs-only classifier must not be present")

def validate_job(job, label, marker)
  steps = job.fetch("steps")
  check(steps.length >= 3, "#{label}: expected full validation steps")
  checkout = steps.fetch(0)
  check(checkout.fetch("uses").start_with?("actions/checkout@"), "#{label}: checkout missing")
  checkout_with = checkout.fetch("with", {})
  check(!checkout_with.key?("ref"), "#{label}: checkout must use event ref")
  check(checkout.fetch("env").fetch("GIT_DEFAULT_HASH") == "sha256", "#{label}: SHA-256 required")
  verify = steps.fetch(1)
  check(verify.fetch("name") == "Verify checked-out event commit", "#{label}: merge SHA check missing")
  check(verify.fetch("run").include?("test -n \"$GITHUB_SHA\""),
    "#{label}: event SHA must be required")
  check(verify.fetch("run").include?("git rev-parse HEAD"),
    "#{label}: checked-out merge SHA must be verified")
  marker_index = steps.each_index.find { |index| steps[index]["name"] == marker }
  check(marker_index == steps.length - 1, "#{label}: full marker must be final")
  check(steps.fetch(marker_index).fetch("run") == 'test "${GITHUB_ACTIONS}" = "true"',
    "#{label}: marker must prove successful terminal step")
  unexpected_skips = steps.filter_map do |step|
    next unless step["if"]
    step["uses"]&.start_with?("actions/upload-artifact@") ? nil : step
  end
  check(unexpected_skips.empty?, "#{label}: full suite must not contain conditional steps")
  steps
end

app_steps = validate_job(jobs.fetch("app"), "app", "Full app validation complete")
terraform_steps = validate_job(jobs.fetch("terraform"), "terraform", "Full Terraform validation complete")

app_commands = app_steps.filter_map { |step| step["run"] }.join("\n")
%w[
  npm\ run\ check:toolchain
  npm\ ci
  node\ --test\ tests/ci-validation-evidence.test.mjs
  ruby\ tests/deploy-validation-gate.test.rb
  ruby\ tests/validate-workflow.test.rb
  node\ --test\ tests/mcp-server.test.mjs
  node\ --test\ tests/map-publishing.test.mjs
  npm\ test
  npm\ run\ test:e2e
  npm\ run\ build
].each do |command|
  check(app_commands.include?(command), "app full suite missing #{command}")
end

terraform_commands = terraform_steps.filter_map { |step| step["run"] }.join("\n")
check(terraform_commands.include?("terraform fmt -check -recursive infra"), "terraform full suite missing format")
check(terraform_commands.include?("terraform -chdir=infra validate"), "terraform full suite missing validate")

puts "Validate workflow trigger, concurrency, full-suite, and marker regression passed."
