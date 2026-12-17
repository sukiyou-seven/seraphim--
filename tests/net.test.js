const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const registerNet = require('../lib/toolbox/net');
const netTest = registerNet._test;

function makeContext(overrides = {}) {
  const events = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seraphim-net-'));
  const ctx = {
    platform: process.platform,
    home: dir,
    userData: dir,
    dataDir: dir,
    sendEvent: (name, data) => events.push({ name, data }),
    onDispose: () => {},
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    shell: { openExternal: async (url) => ({ url }) },
    ...overrides
  };
  const actions = registerNet(ctx);
  return { actions, events, dir, ctx };
}

function waitFor(predicate, timeoutMs = 3000, label = '条件') {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      let value;
      try { value = predicate(); } catch { value = undefined; }
      if (value) { resolve(value); return; }
      if (Date.now() - started > timeoutMs) { reject(new Error(`等待超时：${label}`)); return; }
      setTimeout(tick, 10);
    };
    tick();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// ---------------------------------------------------------------------------
// cURL
// ---------------------------------------------------------------------------

test('网络工具箱：cURL 解析覆盖常用参数、认证、表单与未识别参数', async () => {
  const { actions } = makeContext();
  const parsed = await actions['net.curl.parse']({
    command: `curl -X POST 'https://example.com/api?a=1' \\
      -H 'Content-Type: application/json' -H 'X-Token: abc' \\
      -u 'alice:s3cr3t' -b 'sid=42' -A 'Seraphim/1.0' -e 'https://ref.example' \\
      -F 'title=测试' -F 'avatar=@/tmp/头像.png;type=image/png' \\
      -F 'empty=@/tmp/empty.bin' -k -L --compressed -sS -v \\
      --connect-timeout 3 --max-time 9 -o out.json --unknown-flag`
  });
  const request = parsed.request;
  assert.equal(request.url, 'https://example.com/api?a=1');
  assert.equal(request.method, 'POST');
  assert.equal(request.bodyMode, 'multipart');
  assert.deepEqual(request.headers, [
    { name: 'Content-Type', value: 'application/json', enabled: true },
    { name: 'X-Token', value: 'abc', enabled: true }
  ]);
  assert.equal(request.authMode, 'basic');
  assert.equal(request.username, 'alice');
  assert.equal(request.password, 's3cr3t');
  assert.equal(request.cookies, 'sid=42');
  assert.equal(request.userAgent, 'Seraphim/1.0');
  assert.equal(request.referer, 'https://ref.example');
  assert.equal(request.followRedirects, true);
  assert.equal(request.insecure, true);
  assert.equal(request.compressed, true);
  assert.equal(request.silent, true);
  assert.equal(request.verbose, true);
  assert.equal(request.connectTimeout, '3');
  assert.equal(request.maxTime, '9');
  assert.equal(request.outputFile, 'out.json');
  assert.deepEqual(request.dataFields, [{ name: 'title', value: '测试', enabled: true }]);
  assert.deepEqual(request.fileFields.map((f) => [f.name, f.value, f.contentType]), [
    ['avatar', '/tmp/头像.png', 'image/png'],
    ['empty', '/tmp/empty.bin', '']
  ]);
  assert.deepEqual(parsed.unknown, ['--unknown-flag']);
});

test('网络工具箱：cURL 解析 -d/--data-urlencode/-G/--get 与 --json', async () => {
  const { actions } = makeContext();
  const form = await actions['net.curl.parse']({ command: `curl https://e.test/x -d 'a=1&b=%E4%B8%AD'` });
  assert.equal(form.request.method, 'POST');
  assert.equal(form.request.bodyMode, 'form');
  assert.deepEqual(form.request.dataFields, [
    { name: 'a', value: '1', enabled: true },
    { name: 'b', value: '中', enabled: true }
  ]);

  const json = await actions['net.curl.parse']({ command: `curl https://e.test/x -d '{"k":1}'` });
  assert.equal(json.request.bodyMode, 'json');
  assert.equal(json.request.rawBody, '{"k":1}');

  const get = await actions['net.curl.parse']({ command: `curl -G --data-urlencode 'q=hello world' --data 'x=1' 'https://e.test/s?p=1'` });
  assert.equal(get.request.method, 'GET');
  assert.equal(get.request.bodyMode, 'none');
  assert.equal(get.request.url, 'https://e.test/s?p=1&q=hello%20world&x=1');
  assert.equal(get.warnings.length, 0);

  const getOnly = await actions['net.curl.parse']({ command: `curl -G -d 'a=1' -d 'b=2' https://e.test/` });
  assert.equal(getOnly.request.url, 'https://e.test/?a=1&b=2');
  assert.equal(getOnly.request.method, 'GET');

  const jsonFlag = await actions['net.curl.parse']({ command: `curl --json '{"x":2}' https://e.test/` });
  assert.equal(jsonFlag.request.method, 'POST');
  assert.equal(jsonFlag.request.bodyMode, 'json');
  assert.ok(jsonFlag.request.headers.some((h) => h.name === 'Content-Type' && h.value === 'application/json'));

  const badHeader = await actions['net.curl.parse']({ command: `curl https://e.test/ -H 'BrokenHeader' -b @cookies.txt` });
  assert.equal(badHeader.request.headers.length, 0);
  assert.ok(badHeader.warnings.some((line) => line.includes('没有冒号')));
  assert.ok(badHeader.warnings.some((line) => line.includes('cookie 文件')));

  const empty = await actions['net.curl.parse']({ command: '' });
  assert.ok(empty.warnings.length > 0);
});

test('网络工具箱：表单生成 cURL 三种输出风格并保留禁用项', async () => {
  const { actions } = makeContext();
  const request = {
    url: 'https://api.test/v1/chat?x=1',
    method: 'POST',
    headers: [
      { name: 'X-A', value: '1', enabled: true },
      { name: 'X-Off', value: 'no', enabled: false },
      { name: 'Content-Type', value: 'application/json', enabled: true }
    ],
    bodyMode: 'json',
    rawBody: '{"hello":"世界"}',
    authMode: 'bearer',
    bearerToken: 'tok-123',
    cookies: 'c=1',
    userAgent: 'UA/2',
    referer: 'https://r.test',
    followRedirects: true,
    insecure: true,
    compressed: true,
    silent: true,
    verbose: false,
    connectTimeout: '4',
    maxTime: '12',
    outputFile: 'resp file.json'
  };
  const multi = (await actions['net.curl.build']({ request, style: 'multiLine' })).command;
  assert.match(multi, /^curl -X POST \\\n/);
  assert.ok(multi.includes("-H 'X-A: 1'"));
  assert.ok(multi.includes("-H 'Authorization: Bearer tok-123'"));
  assert.ok(!multi.includes('X-Off'));
  assert.ok(multi.includes("-d '{\"hello\":\"世界\"}'"));
  assert.equal((multi.match(/Content-Type/g) || []).length, 1); // 已有同名头，不重复添加
  assert.ok(multi.includes("-o 'resp file.json'"));
  assert.ok(multi.includes('-L') && multi.includes('-k') && multi.includes('--compressed'));
  assert.ok(multi.includes('--connect-timeout 4') && multi.includes('-m 12'));

  const single = (await actions['net.curl.build']({ request, style: 'singleLine' })).command;
  assert.ok(!single.includes('\\\n'));
  assert.ok(single.includes('--data-raw') || single.includes("-d "));

  const pretty = (await actions['net.curl.build']({ request, style: 'pretty' })).command;
  assert.ok(pretty.includes('-H '));
  assert.ok(!pretty.includes('--compressed'));
  assert.ok(!pretty.includes('--connect-timeout'));

  const getForm = (await actions['net.curl.build']({
    request: { url: 'https://g.test/', method: 'GET', bodyMode: 'form', dataFields: [{ name: 'q', value: 'a b', enabled: true }] },
    style: 'singleLine'
  })).command;
  assert.ok(getForm.startsWith('curl -G https://g.test/'));
  assert.ok(getForm.includes("--data-urlencode 'q=a b'"));

  const head = (await actions['net.curl.build']({
    request: { url: 'https://h.test/', method: 'POST', headOnly: true, bodyMode: 'json', rawBody: '{"a":1}' },
    style: 'singleLine'
  })).command;
  assert.equal(head, 'curl -I https://h.test/');

  const multipart = (await actions['net.curl.build']({
    request: {
      url: 'https://m.test/upload', method: 'POST', bodyMode: 'multipart',
      dataFields: [{ name: 'note', value: '你好', enabled: true }],
      fileFields: [{ name: 'file', value: '/tmp/a b.png', contentType: 'image/png', enabled: true }]
    },
    style: 'singleLine'
  })).command;
  assert.ok(multipart.includes("-F 'note=你好'"));
  assert.ok(multipart.includes("-F 'file=@/tmp/a b.png;type=image/png'"));
});

test('网络工具箱：cURL 解析与生成往返后保持关键语义', async () => {
  const { actions } = makeContext();
  const original = {
    url: 'https://round.test/path',
    method: 'POST',
    headers: [{ name: 'X-One', value: 'two words', enabled: true }],
    bodyMode: 'json',
    rawBody: '{"a":"b c"}',
    authMode: 'basic',
    username: 'user',
    password: 'p@ss:word',
    followRedirects: true,
    insecure: true
  };
  const command = (await actions['net.curl.build']({ request: original, style: 'singleLine' })).command;
  const parsed = (await actions['net.curl.parse']({ command })).request;
  assert.equal(parsed.url, original.url);
  assert.equal(parsed.method, 'POST');
  assert.equal(parsed.bodyMode, 'json');
  assert.equal(parsed.rawBody, original.rawBody);
  assert.equal(parsed.authMode, 'basic');
  assert.equal(parsed.username, 'user');
  assert.equal(parsed.password, 'p@ss:word');
  assert.equal(parsed.followRedirects, true);
  assert.equal(parsed.insecure, true);
});

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

test('网络工具箱：HTTP 请求支持重定向链、耗时、请求头与响应头', async (t) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/final' });
        res.end();
        return;
      }
      if (req.url === '/chained') {
        res.writeHead(301, { Location: '/redirect' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Custom': 'yes' });
      res.end(JSON.stringify({ ok: true, url: req.url, method: req.method, body }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { actions } = makeContext();

  const response = (await actions['net.http']({
    url: `${base}/chained`,
    headers: [
      { name: 'X-Test', value: '1', enabled: true },
      { name: 'X-Disabled', value: 'off', enabled: false }
    ],
    followRedirects: true
  })).response;
  assert.equal(response.status, 200);
  assert.equal(response.finalUrl, `${base}/final`);
  assert.equal(response.requestUrl, `${base}/chained`);
  assert.equal(response.redirects.length, 2);
  assert.equal(response.redirects[0].status, 301);
  assert.equal(response.redirects[1].status, 302);
  assert.equal(response.redirects[1].location, `${base}/final`);
  assert.ok(response.timings.ttfb >= 0 && response.timings.total >= response.timings.ttfb);
  assert.equal(response.headersObject['x-custom'], 'yes');
  assert.ok(response.headers.some((h) => h.name === 'X-Custom' && h.value === 'yes'));
  assert.equal(JSON.parse(response.body).url, '/final');
  assert.equal(seen.at(-1).headers['x-test'], '1');
  assert.equal(seen.at(-1).headers['x-disabled'], undefined);

  const noFollow = (await actions['net.http']({ url: `${base}/redirect`, followRedirects: false })).response;
  assert.equal(noFollow.status, 302);
  assert.equal(noFollow.redirects.length, 0);
  assert.equal(noFollow.headersObject.location, '/final');

  const tooMany = (await actions['net.http']({ url: `${base}/chained`, maxRedirects: 1 })).response;
  assert.equal(tooMany.tooManyRedirects, true);
});

test('网络工具箱：HTTP 请求体支持 JSON、表单与 multipart 文件上传', async (t) => {
  const uploads = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      uploads.push({ url: req.url, headers: req.headers, body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ size: body.length }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { actions, dir } = makeContext();

  await actions['net.http']({
    url: `${base}/json`, method: 'POST', bodyMode: 'json',
    rawBody: '{"q":"中文"}'
  });
  assert.equal(uploads[0].headers['content-type'], 'application/json');
  assert.equal(uploads[0].body.toString('utf8'), '{"q":"中文"}');

  await actions['net.http']({
    url: `${base}/form`, method: 'POST', bodyMode: 'form',
    dataFields: [
      { name: 'a', value: '1', enabled: true },
      { name: 'name', value: '张三', enabled: true },
      { name: 'skip', value: 'x', enabled: false }
    ]
  });
  assert.equal(uploads[1].headers['content-type'], 'application/x-www-form-urlencoded; charset=utf-8');
  const form = new URLSearchParams(uploads[1].body.toString('utf8'));
  assert.equal(form.get('a'), '1');
  assert.equal(form.get('name'), '张三');
  assert.equal(form.has('skip'), false);

  const filePath = path.join(dir, 'upload.txt');
  fs.writeFileSync(filePath, 'from-path');
  await actions['net.http']({
    url: `${base}/multipart`, method: 'POST', bodyMode: 'multipart',
    dataFields: [{ name: 'note', value: '说明', enabled: true }],
    fileFields: [
      { name: 'file', filename: 'inline.txt', base64: Buffer.from('from-base64').toString('base64'), contentType: 'text/plain', enabled: true },
      { name: 'fromPath', path: filePath, enabled: true },
      { name: 'ignored', path: filePath, enabled: false }
    ]
  });
  const multipart = uploads[2];
  assert.match(multipart.headers['content-type'], /^multipart\/form-data; boundary=/);
  const text = multipart.body.toString('utf8');
  assert.ok(text.includes('name="note"') && text.includes('说明'));
  assert.ok(text.includes('filename="inline.txt"') && text.includes('from-base64'));
  assert.ok(text.includes('name="fromPath"') && text.includes('from-path'));
  assert.ok(!text.includes('name="ignored"'));

  // GET 默认不带请求体；allowBodyOnGet 可强制发送
  await actions['net.http']({ url: `${base}/get`, method: 'GET', bodyMode: 'raw', rawBody: 'ignored' });
  assert.equal(uploads[3].body.length, 0);
  await actions['net.http']({ url: `${base}/get2`, method: 'GET', bodyMode: 'raw', rawBody: 'forced', allowBodyOnGet: true });
  assert.equal(uploads[4].body.toString('utf8'), 'forced');

  await assert.rejects(() => actions['net.http']({ url: 'ftp://invalid' }), /只支持 http/);
  await assert.rejects(() => actions['net.http']({ url: '' }), /先填写 URL/);
});

test('网络工具箱：HTTP 响应保存、打开链接与二进制响应', async (t) => {
  const binary = Buffer.from([0, 1, 2, 3, 250, 251, 252, 253]);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end(binary);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seraphim-save-'));
  const savePath = path.join(dir, 'out.bin');
  const { actions } = makeContext({
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: savePath }) },
    shell: { openExternal: async (url) => ({ opened: url }) }
  });

  const response = (await actions['net.http']({ url: `http://127.0.0.1:${server.address().port}/bin` })).response;
  assert.equal(response.base64, binary.toString('base64'));
  assert.deepEqual(Buffer.from(response.base64, 'base64'), binary);

  const saved = await actions['net.http.save']({ filename: 'out.bin', base64: response.base64 });
  assert.equal(saved.saved, true);
  assert.equal(saved.bytes, binary.length);
  assert.deepEqual(fs.readFileSync(savePath), binary);

  const savedText = await actions['net.http.save']({ filename: '../evil?.txt', text: '你好' });
  assert.equal(savedText.saved, true);
  assert.equal(fs.readFileSync(savePath, 'utf8'), '你好');

  const opened = await actions['net.open']({ url: 'https://example.com/a' });
  assert.equal(opened.ok, true);
  await assert.rejects(() => actions['net.open']({ url: 'file:///etc/passwd' }), /只支持打开 http\/https/);
  await assert.rejects(() => actions['net.open']({ url: 'not a url' }), /链接格式不正确/);
});

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

test('网络工具箱：Webhook 自定义应答、记录请求并推送事件', async () => {
  const port = await freePort();
  const { actions, events } = makeContext();
  const started = await actions['net.webhook.start']({
    port, host: '127.0.0.1', status: 201, body: 'created', contentType: 'text/plain',
    headers: [{ name: 'X-Mock', value: 'yes', enabled: true }]
  });
  try {
    assert.equal(started.info.port, port);
    assert.ok(started.info.urls.some((url) => url.startsWith(`http://127.0.0.1:${port}/`)));
    assert.equal(started.config.status, 201);

    const response = await fetch(`http://127.0.0.1:${port}/hook/path?q=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client': 'test' },
      body: '{"event":"ping"}'
    });
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('x-mock'), 'yes');
    assert.equal(await response.text(), 'created');

    const entry = await waitFor(() => events.find((item) => item.name === 'webhook.request'), 2000, 'webhook.request 事件').then((item) => item.data);
    assert.equal(entry.method, 'POST');
    assert.equal(entry.url, '/hook/path?q=1');
    assert.equal(entry.body, '{"event":"ping"}');
    assert.equal(entry.headers['x-client'], 'test');
    assert.ok(entry.rawHeaders.some((h) => h.name === 'X-Client' && h.value === 'test'));
    assert.equal(entry.truncated, false);

    const status = await actions['net.webhook.status']();
    assert.equal(status.requests.length, 1);
    assert.equal(status.info.port, port);

    // 运行期间更新应答配置
    await actions['net.webhook.start']({ status: 418, body: 'teapot', contentType: 'text/plain' });
    const second = await fetch(`http://127.0.0.1:${port}/second`);
    assert.equal(second.status, 418);
    assert.equal(await second.text(), 'teapot');

    await actions['net.webhook.clear']();
    assert.equal((await actions['net.webhook.status']()).requests.length, 0);
  } finally {
    await actions['net.webhook.stop']();
  }
  // 停止后端口释放
  const after = await actions['net.webhook.status']();
  assert.equal(after.info, null);
});

// ---------------------------------------------------------------------------
// Telnet
// ---------------------------------------------------------------------------

test('网络工具箱：Telnet 端口探测与真实交互会话（收发、统计、协商、关闭）', async (t) => {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write('welcome\r\n');
    socket.on('data', (chunk) => {
      // 忽略 Telnet 协商字节，只回显普通文本
      if (chunk.includes(0xff)) return;
      socket.write(Buffer.concat([Buffer.from('echo:'), chunk]));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;
  const { actions, events } = makeContext();

  const probe = await actions['net.telnet']({ host: '127.0.0.1', port, timeout: 2000 });
  assert.equal(probe.result.ok, true);

  const connected = await actions['net.telnet.connect']({ host: '127.0.0.1', port, timeout: 2000, cols: 100, rows: 30, term: 'xterm-256color' });
  const { sessionId } = connected;
  assert.ok(sessionId);
  assert.equal(connected.terminal.cols, 100);
  assert.equal(connected.terminal.rows, 30);
  assert.equal(connected.terminal.term, 'xterm-256color');
  assert.ok(connected.handshakeMs >= 0);
  assert.ok(connected.peer && connected.local);

  await actions['net.telnet.attach']({ sessionId });
  const info = await waitFor(() => events.find((item) => item.name === 'telnet.event' && item.data.sessionId === sessionId && item.data.type === 'info'), 2000, 'telnet info');
  assert.equal(info.data.terminal.cols, 100);
  assert.ok(info.data.stats);

  const banner = await waitFor(() => events.find((item) => item.name === 'telnet.event' && item.data.sessionId === sessionId && item.data.type === 'data' && item.data.text.includes('welcome')), 2000, 'telnet 欢迎语');
  assert.ok(banner.data.text.includes('welcome'));

  const sent = await actions['net.telnet.send']({ sessionId, text: 'hello', newline: 'crlf' });
  assert.equal(sent.ok, true);
  assert.ok(sent.stats.bytesOut > 0);

  const echoed = await waitFor(() => events.find((item) => item.name === 'telnet.event' && item.data.sessionId === sessionId && item.data.type === 'data' && item.data.text.includes('echo:hello')), 2000, 'telnet 回显');
  assert.ok(echoed.data.text.includes('echo:hello'));

  const resized = await actions['net.telnet.resize']({ sessionId, cols: 120, rows: 40 });
  assert.equal(resized.ok, true);
  assert.equal(resized.cols, 120);
  assert.equal(resized.rows, 40);

  const status = await actions['net.telnet.status']({ sessionId });
  assert.equal(status.connected, true);
  assert.ok(status.stats.bytesIn > 0);
  assert.ok(status.stats.bytesOut > 0);
  assert.ok(Array.isArray(status.log));
  assert.ok(status.log.some((entry) => entry.dir === 'out'));

  await actions['net.telnet.close']({ sessionId });
  const closed = await actions['net.telnet.status']({ sessionId });
  assert.equal(closed.connected, false);

  const closedPort = await freePort();
  const failed = await actions['net.telnet']({ host: '127.0.0.1', port: closedPort, timeout: 800 });
  assert.equal(failed.result.ok, false);
  await assert.rejects(() => actions['net.telnet']({ host: '', port: 0 }), /主机或端口不合法/);
  await assert.rejects(() => actions['net.telnet.send']({ sessionId, text: 'x' }), /Telnet 会话未连接/);
});

// ---------------------------------------------------------------------------
// DNS / Ping / IP 辅助
// ---------------------------------------------------------------------------

test('网络工具箱：本机 DNS 配置可读取', async () => {
  const { actions } = makeContext();
  const local = await actions['net.dns.local']();
  assert.ok(Array.isArray(local.servers));
  assert.ok(Array.isArray(local.hosts));
  assert.ok(typeof local.hostsPath === 'string');
  assert.ok(local.hosts.every((item) => typeof item.ip === 'string' && Array.isArray(item.names) && item.names.length > 0));
});

test('网络工具箱：DNS 查询校验输入并返回结构化结果', async () => {
  const { actions } = makeContext();
  await assert.rejects(() => actions['net.dns']({ domain: '' }), /先填写域名/);
  await assert.rejects(() => actions['net.dns']({ domain: 'example.com', type: 'BOGUS' }), /不支持的记录类型/);
});

test('网络工具箱：dig 输出解析 answer/authority/additional 与 CAA', () => {
  const sample = `; <<>> DiG 9.10.6 <<>> example.com A
;; ANSWER SECTION:
example.com.		300	IN	A	93.184.216.34
example.com.		300	IN	A	93.184.216.35
;; AUTHORITY SECTION:
example.com.		86400	IN	NS	ns1.example.com.
;; ADDITIONAL SECTION:
ns1.example.com.	86400	IN	A	192.0.2.1
;; Query time: 12 msec
`;
  const parsed = netTest.parseDigOutput(sample);
  assert.equal(parsed.answer.length, 2);
  assert.equal(parsed.answer[0].type, 'A');
  assert.equal(parsed.answer[0].value, '93.184.216.34');
  assert.equal(parsed.authority.length, 1);
  assert.equal(parsed.authority[0].type, 'NS');
  assert.equal(parsed.additional.length, 1);
  assert.equal(parsed.additional[0].value, '192.0.2.1');

  const caa = netTest.parseDigOutput(`;; ANSWER SECTION:
example.com. 3600 IN CAA 0 issue "letsencrypt.org"
`);
  assert.equal(caa.answer.length, 1);
  assert.equal(caa.answer[0].type, 'CAA');
  assert.equal(caa.answer[0].value, '0 issue "letsencrypt.org"');
});

test('网络工具箱：Ping 输出解析与命令参数（IPv4/IPv6、包大小、等待上限）', () => {
  const linux = netTest.parsePingOutput(`PING example.com (93.184.216.34) 56(84) bytes of data.
64 bytes from 93.184.216.34: icmp_seq=1 ttl=56 time=12.3 ms
64 bytes from 93.184.216.34: icmp_seq=2 ttl=56 time=13.4 ms
Request timeout for icmp_seq 3

--- example.com ping statistics ---
3 packets transmitted, 2 received, 33.3% packet loss, time 2003ms
rtt min/avg/max/mdev = 12.300/12.850/13.400/0.550 ms
`);
  assert.equal(linux.sent, 3);
  assert.equal(linux.received, 2);
  assert.ok(Math.abs(linux.loss - 33.3) < 0.05);
  assert.equal(linux.min, 12.3);
  assert.equal(linux.max, 13.4);
  assert.equal(linux.packets.length, 3);
  assert.equal(linux.packets[2].timeout, true);

  const mac = netTest.parsePingOutput(`PING 1.1.1.1 (1.1.1.1): 56 data bytes
64 bytes from 1.1.1.1: icmp_seq=0 ttl=58 time=9.1 ms
--- 1.1.1.1 ping statistics ---
1 packets transmitted, 1 packets received, 0.0% packet loss
round-trip min/avg/max/stddev = 9.1/9.1/9.1/0.0 ms`);
  assert.equal(mac.sent, 1);
  assert.equal(mac.received, 1);
  assert.equal(mac.loss, 0);
  assert.equal(mac.average, 9.1);

  const win = netTest.parsePingOutput(`正在 Ping example.com [93.184.216.34] 具有 32 字节的数据:
来自 93.184.216.34 的回复: 字节=32 时间=11ms TTL=56
来自 93.184.216.34 的回复: 字节=32 时间=12ms TTL=56
93.184.216.34 的 Ping 统计信息:
    数据包: 已发送 = 2，已接收 = 2，丢失 = 0 (0% 丢失)，
往返行程的估计时间(以毫秒为单位):
    最短 = 11ms，最长 = 12ms，平均 = 11ms`);
  assert.equal(win.sent, 2);
  assert.equal(win.received, 2);
  assert.equal(win.min, 11);
  assert.equal(win.max, 12);

  const opts = netTest.normalizePingOptions({ count: 5, interval: 2, packetSize: 128, wait: 7000, ipv6: true, resolveReverse: true });
  const command = netTest.pingCommand('example.com', opts);
  assert.ok(command.args.includes('-c') || command.args.join(' ').includes('-c'));
  assert.ok(command.args.includes('128') || command.args.join(' ').includes('128'));
  assert.ok(command.args.includes('example.com'));
  const sizeArg = command.args.find((arg, i) => /^-s$|^-l$/.test(command.args[i - 1] || arg));
  assert.ok(sizeArg === '128' || command.args.includes('128'));

  const v4 = netTest.pingCommand('example.com', netTest.normalizePingOptions({ ipv4: true }));
  assert.ok(v4.args.join(' ').includes('-4') || process.platform === 'win32' || process.platform === 'darwin');
  const v6 = netTest.pingCommand('example.com', netTest.normalizePingOptions({ ipv6: true }));
  if (process.platform === 'darwin') assert.equal(v6.binary, 'ping6');
  else assert.ok(v6.args.join(' ').includes('-6') || process.platform === 'win32');

  const continuous = netTest.normalizePingOptions({ continuous: true, wait: 10 });
  const cmd = netTest.pingCommand('example.com', continuous);
  if (process.platform !== 'win32') assert.ok(!cmd.args.includes('-c'));
});

// ---------------------------------------------------------------------------
// 模块与配置契约
// ---------------------------------------------------------------------------

test('网络工具箱：模块契约导出与 IP 服务清单', async () => {
  const { actions } = makeContext();
  const providers = await actions['net.providers']();
  assert.ok(providers.providers.length >= 5);
  assert.ok(providers.providers.some((item) => item.id === 'ipip'));
  assert.ok(providers.providers.every((item) => item.label && item.scope && item.format));
  assert.equal(typeof netTest.parseCurl, 'function');
  assert.equal(typeof netTest.buildCurl, 'function');
  assert.equal(typeof netTest.buildMultipart, 'function');
  assert.equal(typeof netTest.parseDigOutput, 'function');
});

test('网络工具箱：IP 查询字段补齐、is_bogon 与剪贴板读取', async () => {
  const ipip = netTest.parseIpip('当前 IP：1.2.3.4 来自于：中国 北京 联通');
  assert.equal(ipip.location, '中国 北京');
  assert.equal(ipip.isp, '联通');
  assert.equal(ipip.fields.some((item) => item.label === '地址族' && item.value === 'IPv4'), true);
  assert.equal(ipip.fields.some((item) => item.label === '归属地' && item.value === '中国 北京'), true);

  const ipapi = netTest.parseIpapi({
    status: 'success', query: '8.8.8.8', country: '美国', regionName: '加利福尼亚', city: '山景城',
    zip: '94035', isp: 'Google LLC', org: 'Google', as: 'AS15169', timezone: 'America/Los_Angeles',
    lat: 37.4, lon: -122.1, proxy: true, hosting: true, mobile: false
  });
  assert.equal(ipapi.family, 'IPv4');
  assert.deepEqual(ipapi.tags, ['代理', '机房']);
  assert.ok(ipapi.fields.some((item) => item.label === '邮编' && item.value === '94035'));
  assert.ok(ipapi.fields.some((item) => item.label === '标记' && item.value.includes('代理')));

  const ipapiis = netTest.parseIpapiis({
    ip: '8.8.8.8', location: { country: '美国', region: '加利福尼亚', city: '山景城', timezone: 'America/Los_Angeles', latitude: 37.4, longitude: -122.1 },
    company: { name: 'Google LLC' }, asn: { asn: 15169 }, is_datacenter: true, is_vpn: true
  });
  assert.equal(ipapiis.family, 'IPv4');
  assert.equal(ipapiis.company, 'Google LLC');
  assert.equal(ipapiis.asn, 'AS15169');
  assert.equal(ipapiis.tags.includes('机房'), true);
  assert.equal(ipapiis.tags.includes('代理/VPN'), true);
  assert.ok(ipapiis.fields.some((item) => item.label === '公司' && item.value === 'Google LLC'));
  assert.ok(ipapiis.fields.some((item) => item.label === '类型' && item.value.includes('机房')));
  assert.throws(() => netTest.parseIpapiis({ is_bogon: true }), /保留 \/ 内网地址/);

  const ipwho = netTest.parseIpwho({
    success: true, ip: '2001:4860:4860::8888', country: '美国', region: '加利福尼亚', city: '山景城',
    connection: { isp: 'Google', org: 'Google LLC', asn: 15169 },
    timezone: { id: 'America/Los_Angeles', utc: '-07:00' }, latitude: 37.4, longitude: -122.1, postal: '94035'
  });
  assert.equal(ipwho.family, 'IPv6');
  assert.ok(ipwho.fields.some((item) => item.label === '时区' && item.value.includes('UTC-07:00')));
  assert.ok(ipwho.fields.some((item) => item.label === 'ASN' && item.value === 'AS15169'));

  const info = netTest.parseIpinfo({ ip: '1.1.1.1', country: '澳大利亚', region: '新南威尔士', city: '悉尼', org: 'Cloudflare', hostname: 'one.one.one.one', timezone: 'Australia/Sydney', loc: '-33.8,151.2' });
  assert.ok(info.fields.some((item) => item.label === '反向域名' && item.value === 'one.one.one.one'));

  const { actions } = makeContext({ clipboard: { readText: async () => 'sk-clipboard-value' } });
  const clip = await actions['net.clipboard.read']();
  assert.equal(clip.text, 'sk-clipboard-value');
  const cancelled = await actions['net.ip.cancel']({});
  assert.equal(cancelled.cancelled, false);
});
