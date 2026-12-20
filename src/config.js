const fs = require('fs');
const path = require('path');
const { z } = require('zod');
const { defaultKnownHostsPaths } = require('./hostkeys');

const HostKeyPolicy = z.enum(['tofu', 'strict', 'insecure']);

const HostSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(22),
  user: z.string().min(1),
  password: z.string().optional(),
  privateKeyPath: z.string().min(1).optional(),
  passphrase: z.string().optional(),
  agent: z.string().min(1).optional(),
  sudoPassword: z.string().optional(),
  hostKeyFingerprint: z.string().optional(),
  hostKeyPolicy: HostKeyPolicy.optional(),
  // Linux is the default; Windows hosts are reached through the native
  // OpenSSH Server and run commands in PowerShell instead of bash.
  os: z.enum(['linux', 'windows']).optional(),
});

const ConfigSchema = z
  .object({
    default: z.string().optional(),
    hosts: z.record(z.string(), HostSchema),
    // host-key trust
    knownHosts: z.union([z.string(), z.array(z.string())]).optional(),
    hostKeyPolicy: HostKeyPolicy.optional(),
    // local filesystem boundary for upload/download (opt-in; unset means no
    // restriction, which is what a local-VM dev setup wants)
    localRoots: z.array(z.string()).optional(),
    // refuse a download whose remote size exceeds this; 0 means unlimited
    maxDownloadBytes: z.number().int().min(0).optional(),
    // ssh2 algorithm lists; merged over the built-in SHA-1 removals
    algorithms: z.record(z.string(), z.any()).optional(),
    // restore ssh2's full default offer (put back ssh-rsa / hmac-sha1)
    allowLegacyAlgorithms: z.boolean().optional(),
    // connection pool per host. MaxSessions (sshd, default 10) caps concurrent
    // channels per connection, so throughput scales with the pool, not the queue.
    poolSize: z.number().int().min(1).max(16).optional(),
    channelsPerConnection: z.number().int().min(1).max(8).optional(),
    // SFTP fastGet/fastPut tuning; unset keeps ssh2 defaults (64 / 32768).
    sftpConcurrency: z.number().int().min(1).max(128).optional(),
    sftpChunkSize: z.number().int().min(4096).max(1048576).optional(),
    // Cross-process file lock for write_file/upload/patch_file (mkdir-based).
    fileLock: z
      .object({
        enabled: z.boolean().optional(),
        staleMs: z.number().int().min(1000).max(3600000).optional(),
        timeoutMs: z.number().int().min(100).max(600000).optional(),
      })
      .optional(),
  })
  .refine((c) => Object.keys(c.hosts).length > 0, { message: 'at least one host required' });

function configPath() {
  return process.env.SSH_BRIDGE_CONFIG || path.join(__dirname, '..', 'config.json');
}

function loadConfig() {
  const file = configPath();
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`config not found at ${file} (set SSH_BRIDGE_CONFIG to override)`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`config ${file} is not valid JSON: ${e.message}`);
  }
  const cfg = ConfigSchema.parse(parsed);
  if (cfg.default && !cfg.hosts[cfg.default]) {
    throw new Error(`default host "${cfg.default}" not defined in hosts`);
  }
  return cfg;
}

function knownHostsPaths(cfg, file) {
  // Relative entries resolve against the config file, not the process cwd --
  // the cwd belongs to whichever MCP client spawned the server.
  const base = path.dirname(file);
  const configured = cfg.knownHosts;
  if (Array.isArray(configured)) return configured.map((p) => path.resolve(base, p));
  if (typeof configured === 'string') return [path.resolve(base, configured)];
  return defaultKnownHostsPaths(file);
}

function resolveHost(cfg, name) {
  const key = name || cfg.default || Object.keys(cfg.hosts)[0];
  const entry = cfg.hosts[key];
  if (!entry) throw new Error(`unknown host "${name}"`);
  return {
    name: key,
    ...entry,
    sudoPassword: entry.sudoPassword ?? entry.password,
    // Opt-in: the default trusts whatever host key answers, which is the
    // original behaviour and the right trade for local VMs that get rebuilt.
    hostKeyPolicy: entry.hostKeyPolicy || cfg.hostKeyPolicy || 'insecure',
    os: entry.os || 'linux',
  };
}

module.exports = { loadConfig, resolveHost, knownHostsPaths, configPath };
