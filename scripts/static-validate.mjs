import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workflowPath = path.join(rootDir, '.github', 'workflows', 'build-linux-peer-lock.yml')
const packagePath = path.join(rootDir, 'package.json')
const verifierPath = path.join(rootDir, 'scripts', 'verify-lock.mjs')
const provenancePath = path.join(rootDir, 'scripts', 'write-provenance.mjs')
const sumsPath = path.join(rootDir, 'SHA256SUMS')

const expectedPackageSha256 = 'd98f2877b0f4c911763b528b9e6e872c1c35ccbec48318666f5bb73fc393d4be'
const expectedActionRefs = [
  'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
  'actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38',
  'actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a',
]
const expectedFiles = [
  '.github/workflows/build-linux-peer-lock.yml',
  'README.md',
  'SHA256SUMS',
  'package.json',
  'scripts/static-validate.mjs',
  'scripts/verify-lock.mjs',
  'scripts/write-provenance.mjs',
]

const failures = []
const check = (condition, code, detail = {}) => {
  if (!condition) failures.push({ code, ...detail })
}
const sha256 = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')

const walk = (directory, prefix = '') => {
  const found = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (prefix === '' && entry.name === '.git') {
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) {
        failures.push({ code: 'invalid_git_metadata_entry', path: '.git' })
      }
      continue
    }
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    const fullPath = path.join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      failures.push({ code: 'symlink_not_allowed', path: relative })
    } else if (entry.isDirectory()) {
      found.push(...walk(fullPath, relative))
    } else if (entry.isFile()) {
      found.push(relative.replaceAll('\\', '/'))
    } else {
      failures.push({ code: 'non_regular_entry_not_allowed', path: relative })
    }
  }
  return found
}

const actualFiles = walk(rootDir).sort()
check(JSON.stringify(actualFiles) === JSON.stringify([...expectedFiles].sort()), 'unexpected_candidate_file_set', {
  expected: [...expectedFiles].sort(),
  actual: actualFiles,
})

const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
check(sha256(packagePath) === expectedPackageSha256, 'package_json_hash_mismatch', { actual: sha256(packagePath) })
check(packageJson.private === true, 'package_not_private')
check(packageJson.dependencies?.['@deepseek-ai/dsh'] === '0.1.1-rc.2', 'package_version_not_exact')
check(Object.keys(packageJson.dependencies || {}).length === 1, 'unexpected_root_dependency_count')
check(!packageJson.devDependencies && !packageJson.optionalDependencies && !packageJson.peerDependencies, 'unexpected_dependency_section')

const workflow = fs.readFileSync(workflowPath, 'utf8')
const lines = workflow.split(/\r?\n/)
check(!workflow.includes('\r'), 'workflow_must_use_lf')
check(!workflow.includes('\t'), 'workflow_contains_tab')
check(!workflow.includes('secrets.'), 'workflow_references_secret')
check(!workflow.includes('self-hosted'), 'workflow_uses_self_hosted_runner')
check(!/\bid-token\s*:/.test(workflow), 'workflow_requests_oidc')
check(!/^\s+[^#\n]*:\s*write\s*$/m.test(workflow), 'workflow_requests_write_permission')
check(!/\b(?:push|pull_request|pull_request_target|schedule|repository_dispatch|workflow_call)\s*:/.test(workflow), 'workflow_has_forbidden_trigger')
check(!/--legacy-peer-deps\b/.test(workflow), 'workflow_uses_legacy_peer_deps')
check(!/--force\b/.test(workflow), 'workflow_uses_force')
check(!/\boverrides\b/i.test(workflow), 'workflow_uses_overrides')
check(!/\b(?:sudo|curl|wget|ssh|scp|rsync)\b/.test(workflow), 'workflow_uses_forbidden_command')
check(!/\b(?:feishu|lark|openai|model)\b/i.test(workflow), 'workflow_mentions_external_agent_or_feishu')

const topLevelKeys = lines
  .filter((line) => /^[A-Za-z][A-Za-z0-9_-]*:/.test(line))
  .map((line) => line.slice(0, line.indexOf(':')))
check(JSON.stringify(topLevelKeys) === JSON.stringify(['name', 'on', 'permissions', 'concurrency', 'jobs']), 'unexpected_top_level_workflow_keys', { actual: topLevelKeys })

const onIndex = lines.findIndex((line) => line === 'on:')
const onEnd = lines.findIndex((line, index) => index > onIndex && /^[A-Za-z][A-Za-z0-9_-]*:/.test(line))
const triggerLines = lines.slice(onIndex + 1, onEnd).filter((line) => line.trim() && !line.trimStart().startsWith('#'))
check(JSON.stringify(triggerLines) === JSON.stringify(['  workflow_dispatch:']), 'workflow_dispatch_not_only_trigger', { actual: triggerLines })
check(workflow.includes('permissions:\n  contents: read\n'), 'contents_read_permission_missing')
check(workflow.includes("if: ${{ github.event_name == 'workflow_dispatch' }}"), 'dispatch_event_guard_missing')
check(workflow.includes('runs-on: ubuntu-24.04'), 'runner_not_pinned_to_ubuntu_2404')
check(workflow.includes('timeout-minutes: 20'), 'timeout_missing_or_unexpected')
check(workflow.includes("node-version: '24.14.1'"), 'node_version_not_exact')
check(workflow.includes("NPM_VERSION: '11.11.0'"), 'npm_version_not_exact')
check(workflow.includes('OFFICIAL_REGISTRY: https://registry.npmjs.org/'), 'official_registry_not_pinned')
check(workflow.includes('persist-credentials: false'), 'checkout_credentials_persisted')
check(workflow.includes('package-manager-cache: false'), 'setup_node_cache_not_disabled')
check(workflow.includes('--strict-peer-deps'), 'strict_peer_deps_missing')
check(workflow.includes('test "$(npm --version)" = "$NPM_VERSION"'), 'bundled_npm_exact_version_gate_missing')
check(workflow.includes('DSH_EVIDENCE_NPM_TREE_SHA256'), 'npm_tree_fingerprint_missing')
for (const flag of ['--package-lock-only', '--lockfile-version=3', '--ignore-scripts', '--include=prod', '--include=peer', '--include=optional', '--omit=dev', '--install-strategy=hoisted', '--os=linux', '--cpu=x64', '--libc=glibc', '--save-exact', '--no-audit', '--no-fund']) {
  check(workflow.includes(flag), 'required_npm_flag_missing', { flag })
}
check(workflow.includes('cmp --silent "$BUILD_A/package-lock.json" "$BUILD_B/package-lock.json"'), 'same_run_byte_comparison_missing')
check(workflow.includes('<isolated-cache>') && !workflow.includes('$ISOLATED_CACHE'), 'normalized_command_template_invalid')
check(workflow.includes("actual_entries=\"$(find \"$RESULT_DIR\" -mindepth 1 -maxdepth 1 -printf '%f\\t%y\\n' | sort)\""), 'artifact_entry_type_gate_missing')
check(!workflow.includes('${{ env.RESULT_DIR }}/*'), 'artifact_upload_uses_wildcard_directory')
check(workflow.includes('retention-days: 1'), 'artifact_retention_not_one_day')
check(workflow.includes('if-no-files-found: error'), 'artifact_missing_file_gate_absent')
check(workflow.includes('overwrite: false'), 'artifact_overwrite_not_disabled')

const actionRefs = [...workflow.matchAll(/uses:\s+([^\s#]+)/g)].map((match) => match[1])
check(JSON.stringify(actionRefs) === JSON.stringify(expectedActionRefs), 'unexpected_action_refs', { actual: actionRefs })
for (const actionRef of actionRefs) {
  check(/^[^@\s]+@[0-9a-f]{40}$/.test(actionRef), 'action_not_pinned_to_full_sha', { actionRef })
}

let blockIndent = null
for (let index = 0; index < lines.length; index += 1) {
  const line = lines[index]
  if (!line.trim() || line.trimStart().startsWith('#')) continue
  const indent = line.length - line.trimStart().length
  check(indent % 2 === 0, 'workflow_odd_indentation', { line: index + 1 })
  if (blockIndent !== null && indent > blockIndent) continue
  blockIndent = null
  check(/^\s*(?:-\s+)?[A-Za-z0-9_.-]+:(?:\s.*)?$/.test(line), 'workflow_line_not_mapping_or_sequence', { line: index + 1, text: line })
  if (/\|[-+]?\s*$/.test(line)) blockIndent = indent
}

const verifier = fs.readFileSync(verifierPath, 'utf8')
check(verifier.includes("const EXPECTED_DSH_VERSION = '0.1.1-rc.2'"), 'verifier_dsh_version_missing')
check(verifier.includes("const EXPECTED_NPM_VERSION = '11.11.0'"), 'verifier_npm_version_missing')
check(verifier.includes('const EXPECTED_DSH_SUITE_UNIQUE_COUNT = 170'), 'verifier_exact_suite_count_missing')
check(verifier.includes("const OFFICIAL_REGISTRY = 'registry.npmjs.org'"), 'verifier_registry_gate_missing')
check(!verifier.includes('legacy-peer-deps'), 'verifier_mentions_legacy_peer_mode')

const provenance = fs.readFileSync(provenancePath, 'utf8')
check(!provenance.includes('JSON.stringify(process.env'), 'provenance_dumps_environment')
check(!provenance.includes('secrets.'), 'provenance_references_secret')

const sumLines = fs.readFileSync(sumsPath, 'utf8').trim().split(/\r?\n/)
const sumEntries = new Map()
for (const line of sumLines) {
  const match = line.match(/^([0-9a-f]{64})  ([A-Za-z0-9_./-]+)$/)
  check(Boolean(match), 'invalid_sha256sums_line', { line })
  if (!match) continue
  const relative = match[2]
  check(!relative.startsWith('/') && !relative.includes('..') && relative !== 'SHA256SUMS', 'invalid_sha256sums_path', { relative })
  check(!sumEntries.has(relative), 'duplicate_sha256sums_path', { relative })
  sumEntries.set(relative, match[1])
}
const expectedSumFiles = expectedFiles.filter((fileName) => fileName !== 'SHA256SUMS').sort()
check(JSON.stringify([...sumEntries.keys()].sort()) === JSON.stringify(expectedSumFiles), 'sha256sums_file_set_mismatch', {
  expected: expectedSumFiles,
  actual: [...sumEntries.keys()].sort(),
})
for (const [relative, expectedHash] of sumEntries.entries()) {
  const filePath = path.join(rootDir, relative)
  check(fs.existsSync(filePath) && sha256(filePath) === expectedHash, 'sha256_mismatch', { relative })
}

const result = {
  schemaVersion: 1,
  result: failures.length === 0 ? 'PASS' : 'FAIL',
  classification: failures.length === 0 ? 'Verified' : 'Partial',
  candidateRoot: rootDir,
  files: actualFiles,
  checks: {
    explicitWorkflowDispatchOnly: true,
    contentsReadOnly: true,
    actionsPinnedToCommit: true,
    linuxX64GlibcContract: true,
    exactDshVersion: '0.1.1-rc.2',
    exactNodeVersion: '24.14.1',
    exactNpmVersion: '11.11.0',
    officialRegistryOnly: true,
    strictPeerDeps: true,
    sameRunDoubleGeneration: true,
    localFileHashesVerified: failures.length === 0,
  },
  failures,
  claimBoundary: 'Local static contract verification only. GitHub workflow parsing, runner provisioning, npm resolution, package-lock creation, artifact upload, install, runtime, model, Feishu, publication, and deployment remain unexecuted.',
}

process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
process.exitCode = failures.length === 0 ? 0 : 1
