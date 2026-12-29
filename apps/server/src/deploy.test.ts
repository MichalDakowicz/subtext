import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

// Docker, the network and the clock as small scripts. `live` holds the commit that would answer; a commit in `bad` never does.
const STUBS = {
  docker: `echo "$* port=\${APP_HOST_PORT:-} image=\${DEPLOY_IMAGE:-}" >> "$SANDBOX/calls"
case "$*" in
  *' up '*) commit=$(sed -n 's/^DEPLOY_COMMIT=//p' "$(dirname "$3")/.env")
    if grep -q "$commit" "$SANDBOX/bad"; then : > "$SANDBOX/live"; else echo "$commit" > "$SANDBOX/live"; fi ;;
  *' stop') : > "$SANDBOX/live" ;;
esac`,
  curl: `printf '{"commit":"%s"}' "$(cat "$SANDBOX/live")"`,
  flock: `[ ! -e "$SANDBOX/locked" ]`,
  // The first wait of a deploy that is to be stopped from outside.
  sleep: `if [ -e "$SANDBOX/stop-me" ]; then rm "$SANDBOX/stop-me"; kill -TERM "$PPID"; fi`,
};

// Windows without Git Bash has no sh. CI always has one.
describe.skipIf(spawnSync('sh', ['-c', 'exit 0']).status !== 0)('scripts/deploy.sh', () => {
  let sandbox: string;
  const file = (name: string) => join(sandbox, name);
  const read = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8').trim() : '');
  const liveRelease = () => read('live-dir/current').split('/').at(-1);

  function deploy(command: 'activate' | 'undo', release: string) {
    return spawnSync('sh', ['-c', 'PATH="$(cd ../stubs && pwd):$PATH" exec sh "$0" "$1"', join(ROOT, 'scripts/deploy.sh'), command], {
      cwd: file(release),
      encoding: 'utf8',
      env: {
        ...process.env,
        SANDBOX: sandbox.replaceAll('\\', '/'),
        DEPLOY_DIR: file('live-dir').replaceAll('\\', '/'),
        DEPLOY_URL: 'http://app.test',
        DEPLOY_IMAGE: 'from-the-environment',
        CHECK_TRIES: '2',
      },
    });
  }

  beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), 'subtext-deploy-'));
    for (const folder of ['live-dir', 'stubs']) {
      mkdirSync(file(folder));
    }
    for (const [name, script] of Object.entries(STUBS)) {
      writeFileSync(join(sandbox, 'stubs', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    }
    for (const [name, commit, port] of [
      ['old', OLD, 5001],
      ['new', NEW, 5002],
    ] as const) {
      mkdirSync(file(name));
      writeFileSync(join(sandbox, name, '.env'), `DEPLOY_IMAGE=image-${name}\nDEPLOY_COMMIT=${commit}\n`);
      writeFileSync(join(sandbox, name, 'secrets.env'), `INVITE_CODE=x$y"z\nAPP_HOST_PORT=${port}\n`);
    }
    writeFileSync(file('bad'), '');
    writeFileSync(file('live'), '');
    expect(deploy('activate', 'old').status).toBe(0);
  });
  afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

  it('puts a version live with its own port and image, and notes it', () => {
    expect(deploy('activate', 'new').status).toBe(0);
    expect(read('live')).toBe(NEW);
    expect(liveRelease()).toBe('new');
    const up = read('calls').split('\n').filter((call) => call.includes(' up '));
    expect(up.map((call) => call.replace(/.*--remove-orphans /, ''))).toEqual(['port=5001 image=', 'port=5002 image=']);
  });

  it('brings the version before back when the new one does not answer', () => {
    writeFileSync(file('bad'), NEW);
    expect(deploy('activate', 'new').status).toBe(1);
    expect(read('live')).toBe(OLD);
    expect(liveRelease()).toBe('old');
  });

  it('ends with 143 and the version before when it is stopped from outside', () => {
    writeFileSync(file('bad'), NEW);
    writeFileSync(file('stop-me'), '');
    expect(deploy('activate', 'new').status).toBe(143);
    expect(read('live')).toBe(OLD);
  });

  it('ends with 125 when the version before does not come back either', () => {
    writeFileSync(file('bad'), `${OLD}\n${NEW}`);
    expect(deploy('activate', 'new').status).toBe(125);
    expect(deploy('undo', 'new').status).toBe(125);
  });

  it('stops a failed first version instead of leaving it running', () => {
    rmSync(file('live-dir/current'));
    writeFileSync(file('bad'), NEW);
    expect(deploy('activate', 'new').status).toBe(1);
    expect(read('calls').split('\n').at(-1)).toContain('compose -p subtext stop');
    expect(liveRelease()).toBe('');
  });

  it('undo starts the noted version after a killed activate', () => {
    writeFileSync(file('live'), NEW);
    expect(deploy('undo', 'new').status).toBe(0);
    expect(read('live')).toBe(OLD);
  });

  it('touches nothing while another deploy holds the lock', () => {
    writeFileSync(file('locked'), '');
    rmSync(file('calls'));
    const result = deploy('activate', 'new');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Another deploy is running');
    expect(deploy('undo', 'new').status).toBe(125);
    expect(read('calls')).toBe('');
  });
});

describe('container', () => {
  it('is reachable only from the server itself and does not run as root', () => {
    const ports = /^\s*ports:.*$/m.exec(readFileSync(join(ROOT, 'compose.yml'), 'utf8'))?.[0];
    expect(ports?.trim()).toBe('ports: ["127.0.0.1:${APP_HOST_PORT:?}:8080"]');
    const lastStage = readFileSync(join(ROOT, 'Dockerfile'), 'utf8').split(/^FROM /m).at(-1);
    expect(lastStage?.match(/^USER .*$/gm)).toEqual(['USER node']);
  });

  it('is built without the secrets that lie in the folder', () => {
    const ignored = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split(/\r?\n/);
    expect(ignored).toEqual(expect.arrayContaining(['.env', 'secrets.env']));
    expect(ignored.filter((line) => line.startsWith('!'))).toEqual([]);
  });
});

describe('Dockerfile', () => {
  it('has the label in every stage and no ADD, or the CD program fills the disk or refuses the commit', () => {
    const stages = readFileSync(join(ROOT, 'Dockerfile'), 'utf8').split(/^FROM /m).slice(1);
    expect(stages.length).toBeGreaterThan(1);
    for (const stage of stages) {
      expect(stage).toMatch(/^LABEL cd\.image=subtext$/m);
      expect(stage).not.toMatch(/^\s*(ONBUILD\s+)?ADD\s/im);
    }
  });
});
