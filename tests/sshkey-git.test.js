// SSH 密钥与 Git 工具的后端测试：全部在临时 HOME 与临时仓库里跑，不碰本机真实配置。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const registerSsh = require('../lib/toolbox/sshkey');
const registerGit = require('../lib/toolbox/git');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeContext(home, overrides = {}) {
  const events = [];
  const opened = [];
  const data = {};
  const ctx = {
    home,
    platform: 'darwin',
    dataDir: home,
    userData: home,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(text, 'utf8'),
      decryptString: (buffer) => buffer.toString('utf8')
    },
    clipboard: { writeText() {} },
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    shell: {
      openExternal: async (url) => { opened.push(url); },
      showItemInFolder() {},
      openPath: async () => ''
    },
    storage: (name) => ({
      read: () => data[name] || {},
      write: (value) => { data[name] = value; }
    }),
    sendEvent: (name, payload) => events.push({ name, payload }),
    onDispose: () => {},
    ...overrides
  };
  return { ctx, events, opened, data };
}

function gitCli(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
}

function initBare() {
  const dir = tempDir('seraphim-bare-');
  gitCli(dir, 'init', '--bare', '-b', 'main');
  return dir;
}

async function seedRepo(home, bare) {
  const work = tempDir('seraphim-seed-');
  gitCli(work, 'init', '-b', 'main');
  gitCli(work, 'config', 'user.name', 'Seed');
  gitCli(work, 'config', 'user.email', 'seed@example.test');
  fs.writeFileSync(path.join(work, 'readme.txt'), 'hello\n');
  gitCli(work, 'add', '.');
  gitCli(work, 'commit', '-m', '初始提交');
  gitCli(work, 'remote', 'add', 'origin', bare);
  gitCli(work, 'push', '-u', 'origin', 'main');
  fs.rmSync(work, { recursive: true, force: true });
}

test('sshkey: 生成、列出、详情与删除', async () => {
  const home = tempDir('seraphim-ssh-');
  const { ctx } = makeContext(home);
  const actions = registerSsh(ctx);
  try {
    const created = await actions['sshkey.generate']({ type: 'ed25519', name: 'ci_key', comment: 'ci@test' });
    assert.equal(created.name, 'ci_key');
    assert.match(created.publicKey, /^ssh-ed25519 /);
    const listed = await actions['sshkey.list']();
    assert.equal(listed.dir, path.join(home, '.ssh'));
    assert.equal(listed.keys.length, 1);
    assert.equal(listed.keys[0].hasPublic, true);
    assert.equal(listed.keys[0].bits, 256);
    const detail = await actions['sshkey.inspect']({ name: 'ci_key' });
    assert.match(detail.sha256, /^SHA256:/);
    assert.equal(detail.bits, 256);
    assert.equal(detail.comment, 'ci@test');
    assert.equal(detail.encrypted, false);
    const md5Detail = await actions['sshkey.inspect']({ name: 'ci_key', style: 'md5' });
    assert.match(md5Detail.md5, /^MD5:/);
    await actions['sshkey.delete']({ name: 'ci_key' });
    assert.equal((await actions['sshkey.list']()).keys.length, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sshkey: 权限体检发现过松权限并一键修复', async () => {
  const home = tempDir('seraphim-ssh-');
  const { ctx } = makeContext(home);
  const actions = registerSsh(ctx);
  try {
    await actions['sshkey.generate']({ type: 'ed25519', name: 'loose' });
    const keyPath = path.join(home, '.ssh', 'loose');
    fs.chmodSync(path.join(home, '.ssh'), 0o755);
    fs.chmodSync(keyPath, 0o644);
    const audit = await actions['sshkey.audit']();
    assert.ok(audit.reports.some((item) => item.kind === 'dir' && item.level === 'critical'));
    assert.ok(audit.reports.some((item) => item.kind === 'private' && item.level === 'critical'));
    const fixed = await actions['sshkey.audit.fix']();
    assert.ok(fixed.fixed.length >= 2);
    assert.equal(fs.statSync(keyPath).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(home, '.ssh')).mode & 0o777, 0o700);
    assert.ok(!fixed.reports.some((item) => item.kind === 'dir' && item.level !== 'ok'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sshkey: config 分段解析、缺失密钥告警与一键修复', async () => {
  const home = tempDir('seraphim-ssh-');
  const { ctx } = makeContext(home);
  const actions = registerSsh(ctx);
  try {
    const sshDir = path.join(home, '.ssh');
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    const content = [
      'Host github.com',
      '  HostName github.com',
      '  User git',
      '  IdentityFile ~/.ssh/missing_key',
      '  ForwardAgent yes',
      '',
      'Host work',
      '  HostName git.example.test',
      '  Port 2222',
      '  User deploy'
    ].join('\n');
    fs.writeFileSync(path.join(sshDir, 'config'), content, { mode: 0o600 });
    const parsed = await actions['sshkey.config']();
    assert.equal(parsed.blocks.length, 2);
    assert.equal(parsed.blocks[0].title, 'github.com');
    assert.equal(parsed.blocks[0].port, null);
    assert.deepEqual(parsed.blocks[0].missingIdentityFiles, ['~/.ssh/missing_key']);
    assert.equal(parsed.blocks[1].port, 2222);
    const fixed = await actions['sshkey.config.fix']();
    assert.deepEqual(fixed.fixed, ['~/.ssh/missing_key']);
    assert.match(fixed.content, /# \[已修复\] 缺失密钥：IdentityFile ~\/\.ssh\/missing_key/);
    assert.deepEqual(fixed.blocks[0].missingIdentityFiles, []);
    const saved = await actions['sshkey.config.save']({ content: 'Host fresh\n  HostName fresh.test\n' });
    assert.equal(saved.exists, true);
    assert.equal(saved.blocks.length, 1);
    assert.equal(fs.statSync(path.join(sshDir, 'config')).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sshkey: known_hosts 列出并可删除条目', async () => {
  const home = tempDir('seraphim-ssh-');
  const { ctx } = makeContext(home);
  const actions = registerSsh(ctx);
  try {
    const sshDir = path.join(home, '.ssh');
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    const key = 'AAAAC3NzaC1lZDI1NTE5AAAAIGq6kY5Z2m1n+9cJ0h9h5l4w1i9s7F1q2m3n4o5p6q7r';
    fs.writeFileSync(path.join(sshDir, 'known_hosts'), [
      `git.example.test ssh-ed25519 ${key}`,
      `|1|abcdefgh|ijklmnop ssh-ed25519 ${key}`
    ].join('\n'));
    const listed = await actions['sshkey.knownHosts']();
    assert.equal(listed.exists, true);
    assert.equal(listed.lines.length, 2);
    assert.equal(listed.lines[0].host, 'git.example.test');
    assert.equal(listed.lines[1].isHashed, true);
    const removed = await actions['sshkey.knownHosts.remove']({ rawLine: `|1|abcdefgh|ijklmnop ssh-ed25519 ${key}` });
    assert.equal(removed.removed, 1);
    const again = await actions['sshkey.knownHosts']();
    assert.equal(again.lines.length, 1);
    await assert.rejects(() => actions['sshkey.knownHosts.remove']({ host: 'bad host' }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sshkey: authorized_keys 查看、添加、去重与移除', async () => {
  const home = tempDir('seraphim-ssh-');
  const { ctx } = makeContext(home);
  const actions = registerSsh(ctx);
  try {
    await actions['sshkey.generate']({ type: 'ed25519', name: 'laptop', comment: 'laptop' });
    const pub = fs.readFileSync(path.join(home, '.ssh', 'laptop.pub'), 'utf8').trim();
    await assert.rejects(() => actions['sshkey.authorizedAdd']({ key: 'not a key' }));
    const added = await actions['sshkey.authorizedAdd']({ key: pub });
    assert.equal(added.count, 1);
    assert.equal(added.duplicate, false);
    const dup = await actions['sshkey.authorizedAdd']({ key: pub });
    assert.equal(dup.duplicate, true);
    const list = await actions['sshkey.authorizedKeys']();
    assert.equal(list.exists, true);
    assert.equal(list.keys.length, 1);
    assert.match(list.keys[0].sha256, /^SHA256:/);
    assert.equal(fs.statSync(path.join(home, '.ssh', 'authorized_keys')).mode & 0o777, 0o600);
    const removed = await actions['sshkey.authorizedRemove']({ fingerprint: list.keys[0].sha256 });
    assert.equal(removed.removed, 1);
    assert.equal((await actions['sshkey.authorizedKeys']()).keys.length, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sshkey: 公开平台链接与输入校验', async () => {
  const home = tempDir('seraphim-ssh-');
  const { ctx, opened } = makeContext(home);
  const actions = registerSsh(ctx);
  try {
    const link = await actions['sshkey.openPlatform']({ host: 'github.com', kind: 'ssh' });
    assert.equal(link.url, 'https://github.com/settings/ssh/new');
    assert.equal(link.generic, false);
    assert.deepEqual(opened, ['https://github.com/settings/ssh/new']);
    await assert.rejects(() => actions['sshkey.probe']({ host: '-oProxyCommand=bad' }));
    await assert.rejects(() => actions['sshkey.delete']({ name: '../evil' }));
    await assert.rejects(() => actions['sshkey.inspect']({ name: 'nope' }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('git: 地址解析覆盖 HTTPS、scp 与 ssh 端口', async () => {
  const home = tempDir('seraphim-git-');
  const { ctx } = makeContext(home);
  const actions = registerGit(ctx);
  const cases = [
    ['https://github.com/owner/repo.git', 'github.com', 'owner', 'repo', 'git@github.com:owner/repo.git'],
    ['git@gitee.com:owner/repo.git', 'gitee.com', 'owner', 'repo', 'git@gitee.com:owner/repo.git'],
    ['ssh://git@gitlab.com:2222/group/sub/repo.git', 'gitlab.com', 'group/sub', 'repo', 'ssh://git@gitlab.com:2222/group/sub/repo.git'],
    ['github.com/owner/repo', 'github.com', 'owner', 'repo', 'git@github.com:owner/repo.git']
  ];
  for (const [input, host, owner, name, sshURL] of cases) {
    const parsed = await actions['git.parseUrl']({ url: input });
    assert.equal(parsed.ok, true, input);
    assert.equal(parsed.host, host);
    assert.equal(parsed.owner, owner);
    assert.equal(parsed.name, name);
    assert.equal(parsed.folderName, name);
    assert.equal(parsed.sshURL, sshURL);
    assert.equal(parsed.webURL, `https://${host + (input.includes(':2222') ? ':2222' : '')}/${owner}/${name}`);
  }
  assert.equal((await actions['git.parseUrl']({ url: '' })).ok, false);
  assert.equal((await actions['git.parseUrl']({ url: 'not a url' })).ok, false);
  assert.equal((await actions['git.parseUrl']({ url: 'https://github.com/onlyowner' })).ok, false);
  fs.rmSync(home, { recursive: true, force: true });
});

test('git: 仓库初始化、身份、暂存、提交、分支与日志', async () => {
  const home = tempDir('seraphim-git-');
  const repo = tempDir('seraphim-repo-');
  const { ctx } = makeContext(home);
  const actions = registerGit(ctx);
  try {
    await actions['git.init']({ dir: repo });
    assert.equal(await actions['git.status']({ dir: repo }).then((result) => result.isRepo), true);
    assert.deepEqual((await actions['git.log']({ dir: repo })).commits, []);
    const noIdentity = await actions['git.identity']({ dir: repo });
    assert.equal(noIdentity.needsIdentity, true);
    const saved = await actions['git.identity.save']({ dir: repo, name: '测试', email: 'test@example.test', scope: 'local' });
    assert.equal(saved.needsIdentity, false);
    assert.equal(saved.local.name, '测试');
    await assert.rejects(() => actions['git.identity.save']({ dir: repo, name: '', email: 'x', scope: 'local' }));
    fs.writeFileSync(path.join(repo, 'a.txt'), 'first\n');
    const status = await actions['git.status']({ dir: repo });
    assert.equal(status.status.clean, false);
    assert.equal(status.status.files[0].path, 'a.txt');
    await actions['git.stage']({ dir: repo, files: ['a.txt'] });
    const staged = await actions['git.status']({ dir: repo });
    assert.equal(staged.status.files[0].index, 'A');
    await actions['git.unstage']({ dir: repo, files: ['a.txt'] });
    assert.equal((await actions['git.status']({ dir: repo })).status.files[0].untracked, true);
    await actions['git.stage']({ dir: repo });
    await actions['git.commit']({ dir: repo, message: '第一版' });
    const commits = (await actions['git.log']({ dir: repo })).commits;
    assert.equal(commits.length, 1);
    assert.equal(commits[0].subject, '第一版');
    assert.equal(commits[0].author, '测试');
    await actions['git.newBranch']({ dir: repo, branch: 'feature' });
    const branches = (await actions['git.branches']({ dir: repo })).branches;
    assert.ok(branches.some((item) => item.name === 'feature' && item.current));
    await actions['git.checkout']({ dir: repo, branch: 'main' });
    await assert.rejects(() => actions['git.checkout']({ dir: repo, branch: '--bad' }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('git: 克隆浅克隆、进度事件与重名目录推导', async (t) => {
  const home = tempDir('seraphim-git-');
  const bare = initBare();
  const parent = tempDir('seraphim-clone-');
  const { ctx, events } = makeContext(home);
  const actions = registerGit(ctx);
  try {
    await seedRepo(home, bare);
    const url = `file://${bare}`;
    // 目录推导用远程地址；本地 file:// 地址只用来验证克隆本身。
    const suggestion = await actions['git.suggestDir']({ url: 'https://github.com/owner/demo.git', parent });
    assert.equal(suggestion.ok, true);
    assert.equal(suggestion.dir, path.join(parent, 'demo'));
    fs.mkdirSync(suggestion.dir);
    const duplicate = await actions['git.suggestDir']({ url: 'https://github.com/owner/demo.git', parent });
    assert.equal(duplicate.dir, `${suggestion.dir}-2`);
    const target = path.join(parent, 'demo-clone');
    const result = await actions['git.clone']({ url, dir: target, depth: 1, taskId: 'clone-1' });
    assert.equal(fs.existsSync(path.join(target, '.git')), true);
    assert.equal(result.dir, target);
    assert.ok(events.some((event) => event.name === 'git.event' && event.payload.kind === 'clone' && event.payload.type === 'done'));
    const commitCount = gitCli(target, 'rev-list', '--count', 'HEAD').trim();
    assert.equal(commitCount, '1');
    const emptyDir = path.join(parent, 'occupied');
    fs.mkdirSync(emptyDir);
    fs.writeFileSync(path.join(emptyDir, 'keep.txt'), 'x');
    await assert.rejects(() => actions['git.clone']({ url, dir: emptyDir }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bare, { recursive: true, force: true });
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('git: 推送失败后先拉取再重试', async () => {
  const home = tempDir('seraphim-git-');
  const bare = initBare();
  const { ctx } = makeContext(home);
  const actions = registerGit(ctx);
  const cloneDir = path.join(home, 'work');
  try {
    await seedRepo(home, bare);
    await actions['git.clone']({ url: bare, dir: cloneDir, depth: 0 });
    await actions['git.identity.save']({ dir: cloneDir, name: 'Worker', email: 'worker@example.test', scope: 'local' });
    // 另一个人往远程推了新提交，工作副本落后了
    const other = tempDir('seraphim-other-');
    gitCli(other, 'clone', bare, '.');
    gitCli(other, 'config', 'user.name', 'Other');
    gitCli(other, 'config', 'user.email', 'other@example.test');
    fs.writeFileSync(path.join(other, 'other.txt'), 'remote change\n');
    gitCli(other, 'add', '.');
    gitCli(other, 'commit', '-m', '别人的提交');
    gitCli(other, 'push', 'origin', 'main');
    fs.rmSync(other, { recursive: true, force: true });
    const result = await actions['git.push']({ dir: cloneDir, remote: 'origin', pullThenRetry: true });
    assert.equal(result.pulled, true);
    assert.equal(result.retried, true);
    assert.equal(fs.existsSync(path.join(cloneDir, 'other.txt')), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bare, { recursive: true, force: true });
  }
});

test('git: 平台账号令牌加密保存且不回传明文', async () => {
  const home = tempDir('seraphim-git-');
  const { ctx, data } = makeContext(home);
  const actions = registerGit(ctx);
  try {
    const saved = await actions['git.account.save']({ host: 'github.com', name: '个人', token: 'ghp_secret_token' });
    assert.equal(saved.accounts.length, 1);
    assert.equal(saved.accounts[0].name, '个人');
    assert.equal(saved.accounts[0].username, 'x-access-token');
    assert.equal('token' in saved.accounts[0], false);
    assert.equal(JSON.stringify(saved).includes('ghp_secret_token'), false);
    const stored = data.git.accounts[0].token;
    assert.equal(stored.encrypted, true);
    assert.equal(stored.value.includes('ghp_secret_token'), false);
    const list = await actions['git.accounts']();
    assert.equal(JSON.stringify(list).includes('ghp_secret_token'), false);
    assert.equal(list.accounts.length, 1);
    const removed = await actions['git.account.remove']({ id: saved.accounts[0].id });
    assert.equal(removed.accounts.length, 0);
    await assert.rejects(() => actions['git.account.save']({ host: 'github.com', token: '' }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('git: SSH 密钥生成与平台入口', async () => {
  const home = tempDir('seraphim-git-');
  const { ctx, opened } = makeContext(home);
  const actions = registerGit(ctx);
  try {
    const created = await actions['git.ssh.generate']({ name: 'work_ed25519', comment: 'work' });
    assert.equal(created.name, 'work_ed25519');
    assert.match(created.publicKey, /^ssh-ed25519 /);
    assert.match(created.sha256, /^SHA256:/);
    const listed = await actions['git.ssh.list']();
    assert.equal(listed.keys.length, 1);
    assert.equal(listed.keys[0].name, 'work_ed25519');
    await assert.rejects(() => actions['git.ssh.generate']({ name: 'work_ed25519' }));
    await assert.rejects(() => actions['git.ssh.test']({ host: 'bad host' }));
    const platform = await actions['git.openPlatform']({ host: 'gitee.com', kind: 'token' });
    assert.equal(platform.url, 'https://gitee.com/profile/personal_access_tokens');
    assert.equal(platform.generic, false);
    assert.deepEqual(opened, ['https://gitee.com/profile/personal_access_tokens']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
