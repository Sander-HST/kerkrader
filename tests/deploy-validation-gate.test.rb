require "yaml"
require "open3"

workflow = YAML.load_file(File.join(__dir__, "../.github/workflows/deploy.yml"))
jobs = workflow.fetch("jobs")

def check(condition, message)
  raise message unless condition
end

evidence = jobs.fetch("evidence")
check(evidence.fetch("needs") == "verify-release", "evidence must follow release verification")
check(!evidence.key?("if") && !evidence["continue-on-error"], "evidence must not hide job failures")
check(evidence.fetch("permissions") == { "contents" => "read", "actions" => "read" }, "evidence permissions must be read-only")
check(!evidence.key?("environment"), "evidence must not use a production environment")
check(evidence.fetch("outputs").fetch("reuse") == "${{ steps.evidence.outputs.reuse }}", "evidence must expose the helper output")
steps = evidence.fetch("steps")
check(steps.length == 4, "unexpected evidence steps")
check(steps[0].fetch("uses").start_with?("actions/checkout@"), "evidence must check out event commit")
check(steps[0].fetch("with").fetch("persist-credentials") == false && !steps[0].fetch("with").key?("ref"), "checkout must not persist credentials or override ref")
check(steps[0].fetch("env").fetch("GIT_DEFAULT_HASH") == "sha256", "evidence checkout must support SHA-256")
check(steps[1].fetch("run") == 'test -n "$GITHUB_SHA" && test "$(git rev-parse HEAD)" = "$GITHUB_SHA"', "evidence must verify event commit")
check(steps[2].fetch("uses").start_with?("actions/setup-node@") && steps[2].fetch("with").fetch("node-version-file") == "package.json", "evidence must use pinned Node")
check(steps[3].fetch("id") == "evidence" && steps[3].fetch("run") == "node scripts/ci-validation-evidence.mjs", "evidence must invoke helper")
check(steps[3].fetch("env") == { "GITHUB_TOKEN" => "${{ github.token }}" }, "helper must receive only the GitHub token explicitly")
steps.each { |step| check(!step.key?("if") && !step["continue-on-error"], "evidence steps must not hide failures") }

validate = jobs.fetch("validate")
check(validate.fetch("needs") == %w[verify-release evidence], "fallback needs release verification and evidence")
check(validate.fetch("if") == "${{ needs.evidence.outputs.reuse == 'false' }}", "fallback must run only on explicit false")
check(validate.fetch("uses") == "./.github/workflows/validate.yml", "fallback must run the full reusable workflow")
check(!validate["continue-on-error"], "fallback failure must not be ignored")

gate = jobs.fetch("validation-gate")
check(gate.fetch("needs") == %w[verify-release evidence validate], "gate must observe all required jobs")
check(gate.fetch("if") == "${{ always() && !cancelled() }}", "gate must evaluate skips but not cancellation")
check(!gate["continue-on-error"], "gate failure must not be ignored")
step = gate.fetch("steps").fetch(0)
check(gate.fetch("steps").length == 1 && !step.key?("if") && !step["continue-on-error"], "gate check must be mandatory")
check(step.fetch("env") == {
  "RELEASE_RESULT" => "${{ needs.verify-release.result }}",
  "EVIDENCE_RESULT" => "${{ needs.evidence.result }}",
  "REUSE" => "${{ needs.evidence.outputs.reuse }}",
  "VALIDATE_RESULT" => "${{ needs.validate.result }}"
}, "gate must use actual job outcomes")
check(jobs.fetch("plan").fetch("needs") == "validation-gate" && !jobs.fetch("plan").key?("if"), "plan must require successful gate")
check(jobs.fetch("apply").fetch("needs") == "plan" && !jobs.fetch("apply").key?("if"), "apply must require successful plan")

results = %w[success failure cancelled skipped]
reuses = ["true", "false", "", "unexpected"]
results.product(results, reuses, results).each do |release, evidence_result, reuse, validation|
  env = {
    "RELEASE_RESULT" => release,
    "EVIDENCE_RESULT" => evidence_result,
    "REUSE" => reuse,
    "VALIDATE_RESULT" => validation
  }
  _, _, status = Open3.capture3(env, "bash", "-e", "-c", step.fetch("run"))
  expected = release == "success" && evidence_result == "success" &&
    ((reuse == "true" && validation == "skipped") || (reuse == "false" && validation == "success"))
  check(status.success? == expected, "incorrect gate result for #{env.inspect}")
end

puts "Deployment validation gate wiring and truth table passed."
