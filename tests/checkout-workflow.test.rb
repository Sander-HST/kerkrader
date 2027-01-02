require "yaml"
require "open3"

root, fixture, original, advanced = ARGV
deploy = YAML.load_file(File.join(root, ".github/workflows/deploy.yml"))
validate = YAML.load_file(File.join(root, ".github/workflows/validate.yml"))
maps = YAML.load_file(File.join(root, ".github/workflows/publish-maps.yml"))

def check(condition, message)
  raise message unless condition
end

def checkout(job, label)
  steps = job.fetch("steps")
  matches = steps.each_index.select { |i| steps[i].fetch("uses", "").start_with?("actions/checkout@") }
  check(matches == [0], "#{label}: expected exactly one initial checkout")
  step = steps[0]
  check(!step.key?("if") && !step["continue-on-error"], "#{label}: checkout must not be skipped")
  check(!step.fetch("with", {}).key?("ref"), "#{label}: checkout must use the event ref and commit")
  check(step.fetch("env").fetch("GIT_DEFAULT_HASH") == "sha256", "#{label}: SHA-256 initialization required")
  steps
end

def verify_head(steps, label, fixture, original, advanced)
  step = steps.fetch(1)
  check(step["name"] == "Verify checked-out event commit", "#{label}: missing immediate commit check")
  check(!step.key?("if") && !step["continue-on-error"], "#{label}: commit check must not be skipped")
  [original, advanced, ""].each do |sha|
    _, _, status = Open3.capture3({ "GITHUB_SHA" => sha }, "bash", "-e", "-c", step.fetch("run"), chdir: fixture)
    check(status.success? == (sha == original), "#{label}: unexpected result for event commit #{sha.inspect}")
  end
  _, _, status = Open3.capture3("git", "checkout", "-q", advanced, chdir: fixture)
  check(status.success?, "#{label}: could not check out advanced commit")
  _, _, status = Open3.capture3({ "GITHUB_SHA" => original }, "bash", "-e", "-c", step.fetch("run"), chdir: fixture)
  check(!status.success?, "#{label}: accepted an advanced HEAD")
  _, _, status = Open3.capture3("git", "checkout", "-q", original, chdir: fixture)
  check(status.success?, "#{label}: could not restore fixture")
end

jobs = deploy.fetch("jobs")
%w[verify-release plan apply].each do |name|
  steps = checkout(jobs.fetch(name), "deploy/#{name}")
  check(steps[0].fetch("with").fetch("persist-credentials") == false, "#{name}: credentials persisted")
  if name == "verify-release"
    check(steps[0].fetch("with").fetch("fetch-depth") == 0, "release guard needs tags and history")
    check(steps[1].fetch("run") == 'bash scripts/verify-release.sh "$RELEASE_VERSION" "$GITHUB_REF" "$GITHUB_SHA"', "release guard must check event commit")
  else
    verify_head(steps, "deploy/#{name}", fixture, original, advanced)
    aws_index = steps.index { |step| step.fetch("uses", "").start_with?("aws-actions/configure-aws-credentials@") }
    check(aws_index && aws_index > 1, "#{name}: AWS authentication must follow commit check")
  end
end

plan_steps = jobs.fetch("plan").fetch("steps")
node_index = plan_steps.index { |step| step.fetch("uses", "").start_with?("actions/setup-node@") }
npm_index = plan_steps.index { |step| step["run"] == %q!npm install --global npm@$(node -p "require('./package.json').engines.npm")! }
check_index = plan_steps.index { |step| step["run"] == "npm run check:toolchain" }
ci_index = plan_steps.index { |step| step["run"] == "npm ci" }
check(node_index && npm_index && check_index && ci_index && node_index < npm_index && npm_index < check_index && check_index < ci_index,
  "deploy/plan: install pinned npm after Node setup and before the toolchain check and npm ci")
check(plan_steps[node_index].fetch("with").fetch("node-version-file") == "package.json", "deploy/plan: use pinned Node version")
[node_index, npm_index, check_index, ci_index].each do |index|
  step = plan_steps[index]
  check(!step.key?("if") && !step["continue-on-error"], "deploy/plan: toolchain setup must not be skipped")
end

check(jobs.fetch("validate").fetch("needs") == %w[verify-release evidence], "validation must follow release guard and evidence")
check(jobs.fetch("validate").fetch("uses") == "./.github/workflows/validate.yml", "deployment must use local validation")
%w[app terraform].each do |name|
  steps = checkout(validate.fetch("jobs").fetch(name), "validate/#{name}")
  verify_head(steps, "validate/#{name}", fixture, original, advanced)
end

%w[generate publish rollback].each do |name|
  steps = checkout(maps.fetch("jobs").fetch(name), "maps/#{name}")
  check(steps[0].fetch("with").fetch("persist-credentials") == false, "maps/#{name}: credentials persisted")
  verify_head(steps, "maps/#{name}", fixture, original, advanced)
  next if name == "generate"

  aws_index = steps.index { |step| step.fetch("uses", "").start_with?("aws-actions/configure-aws-credentials@") }
  check(aws_index && aws_index > 1, "maps/#{name}: AWS authentication must follow commit check")
end

puts "Deployment checkout regression tests passed."
