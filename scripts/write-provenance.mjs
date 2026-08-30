import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const resultDir = path.resolve(process.argv[2] || '')
if (!resultDir) {
  throw new Error('usage: write-provenance.mjs <result-dir>')
}

const sha256 = (fileName) => {
  const content = fs.readFileSync(path.join(resultDir, fileName))
  return crypto.createHash('sha256').update(content).digest('hex')
}

const requiredFiles = ['package.json', 'package-lock.json', 'verification.json', 'npm-command-template.txt']
for (const fileName of requiredFiles) {
  const filePath = path.join(resultDir, fileName)
  if (!fs.statSync(filePath).isFile()) {
    throw new Error(`required result file is not a regular file: ${fileName}`)
  }
}

const requiredEnvironment = [
  'GITHUB_REPOSITORY',
  'GITHUB_SHA',
  'GITHUB_REF',
  'GITHUB_WORKFLOW',
  'GITHUB_WORKFLOW_REF',
  'GITHUB_RUN_ID',
  'GITHUB_RUN_ATTEMPT',
  'GITHUB_EVENT_NAME',
  'RUNNER_OS',
  'RUNNER_ARCH',
  'DSH_EVIDENCE_KERNEL',
  'DSH_EVIDENCE_GLIBC',
  'DSH_EVIDENCE_NPM_TREE_SHA256',
]
for (const variableName of requiredEnvironment) {
  if (!process.env[variableName]) {
    throw new Error(`required provenance environment is missing: ${variableName}`)
  }
}
if (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
  throw new Error(`unexpected workflow event: ${process.env.GITHUB_EVENT_NAME}`)
}
if (process.env.RUNNER_OS !== 'Linux' || process.env.RUNNER_ARCH !== 'X64') {
  throw new Error(`unexpected runner: ${process.env.RUNNER_OS}/${process.env.RUNNER_ARCH}`)
}
if (!process.env.DSH_EVIDENCE_GLIBC.startsWith('glibc ')) {
  throw new Error(`unexpected libc evidence: ${process.env.DSH_EVIDENCE_GLIBC}`)
}
if (!/^[0-9a-f]{64}$/.test(process.env.DSH_EVIDENCE_NPM_TREE_SHA256)) {
  throw new Error('invalid npm tree SHA-256 evidence')
}

const provenance = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  classification: 'Candidate',
  claimBoundary: 'Linux x64 glibc strict-peer package-lock candidate only; not an install, release, runtime, model, Feishu, or deployment acceptance.',
  source: {
    repository: process.env.GITHUB_REPOSITORY || null,
    sha: process.env.GITHUB_SHA || null,
    ref: process.env.GITHUB_REF || null,
    workflow: process.env.GITHUB_WORKFLOW || null,
    workflowRef: process.env.GITHUB_WORKFLOW_REF || null,
    runId: process.env.GITHUB_RUN_ID || null,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT || null,
    eventName: process.env.GITHUB_EVENT_NAME || null,
  },
  runner: {
    os: process.env.RUNNER_OS || null,
    arch: process.env.RUNNER_ARCH || null,
    imageOS: process.env.ImageOS || null,
    imageVersion: process.env.ImageVersion || null,
    kernel: process.env.DSH_EVIDENCE_KERNEL || null,
    glibc: process.env.DSH_EVIDENCE_GLIBC || null,
    npmTreeSha256: process.env.DSH_EVIDENCE_NPM_TREE_SHA256 || null,
  },
  toolchain: {
    node: process.version,
    npm: '11.11.0',
    registry: 'https://registry.npmjs.org/',
  },
  target: {
    package: '@deepseek-ai/dsh',
    version: '0.1.1-rc.2',
    os: 'linux',
    cpu: 'x64',
    libc: 'glibc',
    lockfileVersion: 3,
    strictPeerDeps: true,
    ignoreScripts: true,
  },
  reproducibility: {
    sameRunDoubleGenerationByteIdentical: true,
    crossTimeByteIdentityClaimed: false,
  },
  files: Object.fromEntries(requiredFiles.map((fileName) => [fileName, { sha256: sha256(fileName) }])),
}

process.stdout.write(`${JSON.stringify(provenance, null, 2)}\n`)
