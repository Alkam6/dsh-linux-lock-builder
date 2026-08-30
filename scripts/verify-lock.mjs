import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const EXPECTED_DSH_VERSION = '0.1.1-rc.2'
const EXPECTED_DSH_INTEGRITY = 'sha512-UP1UIh6q3Gme/yXRn/QL2P8IsVlv8Shpg22TRJIZPsCRWLm4CBiA1MUvXmJAfsOEETBMLAl+xWPtFw6ICsN3wg=='
const EXPECTED_NPM_VERSION = '11.11.0'
const EXPECTED_DSH_SUITE_UNIQUE_COUNT = 170
const OFFICIAL_REGISTRY = 'registry.npmjs.org'

const candidateDir = path.resolve(process.argv[2] || '')
const npmPackageRoot = path.resolve(process.env.NPM_PACKAGE_ROOT || '')

if (!candidateDir || !npmPackageRoot) {
  throw new Error('usage: verify-lock.mjs <candidate-dir> with NPM_PACKAGE_ROOT set')
}

const require = createRequire(import.meta.url)
const arboristModulePath = path.join(npmPackageRoot, 'node_modules', '@npmcli', 'arborist')
const checksModulePath = path.join(npmPackageRoot, 'node_modules', 'npm-install-checks')
const Arborist = require(arboristModulePath)
const { checkPlatform } = require(checksModulePath)
const npmPackage = JSON.parse(fs.readFileSync(path.join(npmPackageRoot, 'package.json'), 'utf8'))
const arboristPackage = JSON.parse(fs.readFileSync(path.join(arboristModulePath, 'package.json'), 'utf8'))
const checksPackage = JSON.parse(fs.readFileSync(path.join(checksModulePath, 'package.json'), 'utf8'))

const packageJsonPath = path.join(candidateDir, 'package.json')
const packageLockPath = path.join(candidateDir, 'package-lock.json')
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
const lock = JSON.parse(fs.readFileSync(packageLockPath, 'utf8'))

const failures = []
const edgeFailures = []
const platformSkippedOptional = []
const sourceFailures = []

const fail = (code, detail = {}) => {
  failures.push({ code, ...detail })
}

const packageNameFromLocation = (location) => {
  const match = location.match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/)
  return match ? match[1] : null
}

const platformResult = (pkg) => {
  try {
    checkPlatform(pkg, false, { os: 'linux', cpu: 'x64', libc: 'glibc' })
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      code: error?.code || 'EBADPLATFORM',
      required: error?.required || null,
      current: error?.current || { os: 'linux', cpu: 'x64', libc: 'glibc' },
    }
  }
}

if (process.platform !== 'linux') {
  fail('unexpected_runtime_platform', { expected: 'linux', actual: process.platform })
}
if (process.arch !== 'x64') {
  fail('unexpected_runtime_arch', { expected: 'x64', actual: process.arch })
}
if (npmPackage.version !== EXPECTED_NPM_VERSION) {
  fail('unexpected_npm_version', { expected: EXPECTED_NPM_VERSION, actual: npmPackage.version })
}
if (lock.lockfileVersion !== 3) {
  fail('unexpected_lockfile_version', { expected: 3, actual: lock.lockfileVersion })
}

const rootDependencyNames = Object.keys(packageJson.dependencies || {})
if (packageJson.private !== true || rootDependencyNames.length !== 1 || rootDependencyNames[0] !== '@deepseek-ai/dsh') {
  fail('package_json_root_shape_invalid', { private: packageJson.private, dependencies: rootDependencyNames })
}
if (packageJson.dependencies?.['@deepseek-ai/dsh'] !== EXPECTED_DSH_VERSION) {
  fail('package_json_root_not_exact', { actual: packageJson.dependencies?.['@deepseek-ai/dsh'] ?? null })
}
if (lock.packages?.['']?.dependencies?.['@deepseek-ai/dsh'] !== EXPECTED_DSH_VERSION) {
  fail('lock_root_not_exact', { actual: lock.packages?.['']?.dependencies?.['@deepseek-ai/dsh'] ?? null })
}

const dshEntry = lock.packages?.['node_modules/@deepseek-ai/dsh']
if (!dshEntry) {
  fail('top_level_dsh_missing')
} else {
  if (dshEntry.version !== EXPECTED_DSH_VERSION) {
    fail('top_level_dsh_version_mismatch', { actual: dshEntry.version ?? null })
  }
  if (dshEntry.integrity !== EXPECTED_DSH_INTEGRITY) {
    fail('top_level_dsh_integrity_mismatch', { actual: dshEntry.integrity ?? null })
  }
}

let resolvedCount = 0
let integrityCount = 0
let installScriptCount = 0
let deepseekPackageCount = 0
let dshSuiteLocationCount = 0
let cordisPluginGroupCount = 0
const dshSuiteNames = new Set()

for (const [location, pkg] of Object.entries(lock.packages || {})) {
  if (!location) continue
  const packageName = packageNameFromLocation(location)
  if (pkg.link === true) {
    sourceFailures.push({ location, packageName, reason: 'link_entry' })
  }
  if (!pkg.resolved) {
    sourceFailures.push({ location, packageName, reason: 'missing_resolved' })
  } else {
    resolvedCount += 1
    try {
      const resolvedUrl = new URL(pkg.resolved)
      if (resolvedUrl.protocol !== 'https:' || resolvedUrl.hostname !== OFFICIAL_REGISTRY) {
        sourceFailures.push({ location, packageName, reason: 'non_official_registry', resolved: pkg.resolved })
      }
    } catch {
      sourceFailures.push({ location, packageName, reason: 'non_url_resolution', resolved: pkg.resolved })
    }
  }
  if (!pkg.integrity || !/^sha512-/.test(pkg.integrity)) {
    sourceFailures.push({ location, packageName, reason: 'missing_or_non_sha512_integrity' })
  } else {
    integrityCount += 1
  }
  if (pkg.hasInstallScript === true) installScriptCount += 1

  if (packageName?.startsWith('@deepseek-ai/')) {
    deepseekPackageCount += 1
    if (/^0\.1\.1-rc\./.test(pkg.version || '') && pkg.version !== EXPECTED_DSH_VERSION) {
      fail('deepseek_rc_mixed_version', { location, packageName, actual: pkg.version })
    }
    if (packageName === '@deepseek-ai/cordis-plugin-group') {
      cordisPluginGroupCount += 1
    }
  }

  if (packageName === '@deepseek-ai/dsh' || packageName?.startsWith('@deepseek-ai/dsh-')) {
    dshSuiteLocationCount += 1
    dshSuiteNames.add(packageName)
    if (pkg.version !== EXPECTED_DSH_VERSION) {
      fail('dsh_suite_mixed_version', { location, packageName, actual: pkg.version })
    }
  }
}

if (sourceFailures.length > 0) {
  fail('source_or_integrity_gate_failed', { count: sourceFailures.length })
}
if (dshSuiteNames.size !== EXPECTED_DSH_SUITE_UNIQUE_COUNT) {
  fail('unexpected_dsh_suite_unique_count', {
    expected: EXPECTED_DSH_SUITE_UNIQUE_COUNT,
    actual: dshSuiteNames.size,
  })
}
if (cordisPluginGroupCount < 1) {
  fail('required_cordis_plugin_group_missing')
}

const arborist = new Arborist({ path: candidateDir })
let tree
try {
  tree = await arborist.loadVirtual()
} catch (error) {
  fail('arborist_load_virtual_failed', { message: error?.message || String(error), code: error?.code || null })
}

let inventoryNodeCount = 0
let reachableNodeCount = 0
let totalEdgeCount = 0
let requiredProdEdgeCount = 0
let requiredPeerEdgeCount = 0
let optionalEdgeCount = 0
let peerOptionalEdgeCount = 0
let validRequiredPeerEdgeCount = 0

if (tree) {
  inventoryNodeCount = tree.inventory.size
  const visited = new Set()
  const queue = [tree]

  while (queue.length > 0) {
    const node = queue.shift()
    if (!node || visited.has(node)) continue
    visited.add(node)
    reachableNodeCount += 1

    if (Array.isArray(node.errors) && node.errors.length > 0) {
      fail('arborist_node_errors', {
        location: node.location || '',
        name: node.name || null,
        errors: node.errors.map((error) => String(error)),
      })
    }

    for (const edge of node.edgesOut.values()) {
      totalEdgeCount += 1
      const type = edge.type
      const isRequired = type === 'prod' || type === 'peer'
      const isOptional = type === 'optional' || type === 'peerOptional'
      if (type === 'prod') requiredProdEdgeCount += 1
      if (type === 'peer') requiredPeerEdgeCount += 1
      if (type === 'optional') optionalEdgeCount += 1
      if (type === 'peerOptional') peerOptionalEdgeCount += 1

      const edgeDetail = {
        from: node.location || '',
        fromName: node.name || null,
        name: edge.name,
        spec: edge.spec,
        type,
        to: edge.to?.location || null,
        toVersion: edge.to?.version || null,
        error: edge.error || null,
        valid: edge.valid === true,
        peerConflicted: edge.peerConflicted === true,
      }

      if (isRequired && (!edge.to || edge.error !== null || edge.valid !== true || edge.peerConflicted === true)) {
        edgeFailures.push(edgeDetail)
        continue
      }
      if (isOptional && edge.to && (edge.error !== null || edge.valid !== true || edge.peerConflicted === true)) {
        edgeFailures.push(edgeDetail)
        continue
      }

      if (!edge.to) continue
      const targetPlatform = platformResult(edge.to.package || {})
      if (!targetPlatform.ok) {
        if (isOptional) {
          platformSkippedOptional.push({ ...edgeDetail, platform: targetPlatform })
          continue
        }
        edgeFailures.push({ ...edgeDetail, platform: targetPlatform })
        continue
      }

      if (type === 'peer') validRequiredPeerEdgeCount += 1
      if (isRequired || isOptional) queue.push(edge.to)
    }
  }

  if (edgeFailures.length > 0) {
    fail('arborist_runtime_edge_gate_failed', { count: edgeFailures.length })
  }
}

const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  result: failures.length === 0 ? 'PASS' : 'FAIL',
  classification: failures.length === 0 ? 'Verified' : 'Partial',
  target: {
    package: '@deepseek-ai/dsh',
    version: EXPECTED_DSH_VERSION,
    os: 'linux',
    cpu: 'x64',
    libc: 'glibc',
  },
  verifier: {
    file: fileURLToPath(import.meta.url),
    node: process.version,
    npmVersion: npmPackage.version,
    npmPackageRoot,
    arboristVersion: arboristPackage.version,
    installChecksVersion: checksPackage.version,
  },
  lock: {
    path: packageLockPath,
    lockfileVersion: lock.lockfileVersion,
    packageEntries: Object.keys(lock.packages || {}).length,
    resolvedCount,
    integrityCount,
    installScriptCount,
    deepseekPackageCount,
    dshSuiteLocationCount,
    dshSuiteUniqueCount: dshSuiteNames.size,
    cordisPluginGroupCount,
  },
  arborist: {
    inventoryNodeCount,
    reachableNodeCount,
    totalEdgeCount,
    requiredProdEdgeCount,
    requiredPeerEdgeCount,
    validRequiredPeerEdgeCount,
    optionalEdgeCount,
    peerOptionalEdgeCount,
    platformSkippedOptionalCount: platformSkippedOptional.length,
  },
  failures,
  edgeFailures,
  sourceFailures,
  platformSkippedOptional,
  claimBoundary: 'Static virtual dependency closure only. This does not prove npm ci, lifecycle scripts, native modules, DSH startup, model calls, Feishu delivery, publication, or deployment.',
}

process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
process.exitCode = failures.length === 0 ? 0 : 1
