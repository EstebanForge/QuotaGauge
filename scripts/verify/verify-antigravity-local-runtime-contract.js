import fs from 'node:fs';

const root = new URL('../../', import.meta.url);
const providerDir = new URL('src-tauri/src/providers/antigravity/', root);

const sources = fs
  .readdirSync(providerDir)
  .filter((entry) => entry.endsWith('.rs'))
  .map((entry) => ({
    name: entry,
    text: fs.readFileSync(new URL(entry, providerDir), 'utf8'),
  }));

const forbidden = [
  {
    pattern: /cloudcode-pa\.googleapis\.com/,
    why: 'the service quota endpoint must not be called from third-party software',
  },
  {
    pattern: /oauth2\.googleapis\.com/,
    why: 'no OAuth grant may be exchanged for an access token',
  },
  {
    pattern: /v1internal:/,
    why: 'no service RPC may be called directly',
  },
  {
    pattern: /keyring|security_framework::|read_generic_password|read_owned_password/,
    why: 'no credential store entry may be read for this provider',
  },
  {
    pattern: /refresh_token|access_token/,
    why: 'no token may be read or held',
  },
];

for (const source of sources) {
  for (const rule of forbidden) {
    if (rule.pattern.test(source.text)) {
      throw new Error(`${source.name} must not use a service credential: ${rule.why}.`);
    }
  }
}

const required = [
  {
    pattern: /x-codeium-csrf-token/,
    file: 'client.rs',
    why: 'the local runtime must be read over loopback',
  },
  {
    pattern: /"\/quota"/,
    file: 'cli.rs',
    why: 'the headless CLI fallback must ask for the quota report',
  },
];

for (const rule of required) {
  const source = sources.find((entry) => entry.name === rule.file);
  if (!source) {
    throw new Error(`The antigravity provider must keep ${rule.file}.`);
  }
  if (!rule.pattern.test(source.text)) {
    throw new Error(`${rule.file} must keep ${rule.why}.`);
  }
}

const legacy = fs.existsSync(new URL('src-tauri/src/providers/antigravity/auth.rs', root));
if (legacy) {
  throw new Error('The antigravity provider must not keep a credential module.');
}

console.log('The antigravity provider reads only the local runtime and the headless CLI.');
