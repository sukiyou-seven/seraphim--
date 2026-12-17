const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const image = require('../lib/toolbox/image');
const picker = require('../lib/toolbox/picker');

function mockStorage(initial) {
  let state = { ...initial };
  return {
    read: () => ({ ...state }),
    write: (next) => { state = { ...state, ...next }; }
  };
}

function omitScale(result) {
  return { width: result.width, height: result.height };
}

function tinyPng() {
  // 2×2 RGBA PNG：左上红、右上绿、左下半透明白、右下黑。
  const pixels = Buffer.from([
    255, 0, 0, 255, 0, 255, 0, 255,
    255, 255, 255, 128, 0, 0, 0, 255
  ]);
  const zlib = require('node:zlib');
  const raw = Buffer.alloc(2 * (1 + 2 * 4));
  raw[0] = 0; pixels.copy(raw, 1, 0, 8);
  raw[9] = 0; pixels.copy(raw, 10, 8, 16);
  function chunk(type, data) {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

test('image: 格式名归一化与缩放目标计算', () => {
  assert.equal(image.normalizeFormat('JPG'), 'jpeg');
  assert.equal(image.normalizeFormat('tif'), 'tiff');
  assert.equal(image.normalizeFormat('ICO'), 'ico');
  assert.equal(image.extForFormat('ico'), 'ico');
  assert.equal(image.mimeForFormat('ico'), 'image/x-icon');
  assert.throws(() => image.normalizeFormat('svg'), /不支持的输出格式/);

  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { mode: 'width', value: 400 })), { width: 400, height: 200 });
  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { mode: 'height', value: 200 })), { width: 400, height: 200 });
  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { mode: 'percent', value: 50 })), { width: 500, height: 250 });
  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { mode: 'exact', width: 300, height: 300 })), { width: 300, height: 300 });
  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { mode: 'longEdge', value: 400 })), { width: 400, height: 200 });
  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { mode: 'longEdge', value: 2000, noUpscale: true })), { width: 1000, height: 500 });
  assert.deepEqual(omitScale(image.computeResize({ width: 1000, height: 500 }, { width: 300, height: 120 })), { width: 300, height: 120 });
});

test('image: Base64 文本编解码兼容 DataURL、换行与 URL-safe', () => {
  const buffer = Buffer.from('Seraphim 工具箱 — hello');
  const wrapped = image.encodeBase64Text(buffer, { lineWrap: true });
  assert.equal(image.decodeBase64Text(wrapped).base64, buffer.toString('base64'));
  const dataUrl = image.encodeBase64Text(buffer, { asDataUrl: true, mime: 'image/png' });
  const decoded = image.decodeBase64Text(dataUrl);
  assert.equal(decoded.mime, 'image/png');
  assert.equal(decoded.base64, buffer.toString('base64'));
  const urlSafe = wrapped.replace(/\+/g, '-').replace(/\//g, '_').replace(/\n/g, ' ');
  assert.equal(image.decodeBase64Text(urlSafe).base64, buffer.toString('base64'));
  assert.throws(() => image.decodeBase64Text('   '), /Base64 内容为空/);
  assert.throws(() => image.decodeBase64Text('!!!!'), /不是有效的 Base64/);
});

test('image: 文件头识别与 DataURL 解析', () => {
  const png = tinyPng();
  const ico = image.buildIco([{ size: 256, buffer: png }, { size: 16, buffer: png }]);
  assert.equal(image.sniffFormat(ico), 'ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 2);
  assert.equal(ico.readUInt8(6), 0);
  assert.equal(ico.readUInt8(22), 16);
  assert.equal(image.sniffFormat(png), 'png');
  assert.equal(image.dataUrlBytes(`data:image/png;base64,${png.toString('base64')}`), png.length);
  const parsed = image.parseDataUrl(`data:image/png;base64,${png.toString('base64')}`);
  assert.equal(parsed.mime, 'image/png');
  assert.equal(image.sniffFormat(parsed.buffer), 'png');
  assert.equal(image.extForFormat('jpeg'), 'jpg');
});

test('image: Base64 actions 编码、解码与错误提示', async () => {
  const actions = image({ platform: 'linux', dataDir: os.tmpdir(), storage: () => mockStorage({}) });
  const png = tinyPng();
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
  const encoded = await actions['image.base64.encode']({ dataUrl, asDataUrl: false, lineWrap: true });
  assert.equal(encoded.bytes, png.length);
  assert.equal(encoded.text, image.encodeBase64Text(png, { lineWrap: true }));
  assert.match(encoded.text, /\n/);

  const withPrefix = await actions['image.base64.encode']({ dataUrl, asDataUrl: true });
  assert.ok(withPrefix.text.startsWith('data:image/png;base64,'));

  await assert.rejects(() => actions['image.base64.decode']({ text: 'aGVsbG8=' }), /不是可识别的图片格式/);
  await assert.rejects(() => actions['image.base64.decode']({ text: '!!!!' }), /不是有效的 Base64/);
});

test('picker: 颜色解析、多格式输出与配色建议', () => {
  assert.deepEqual(picker.parseColor('#f80'), { r: 255, g: 136, b: 0, a: 1 });
  assert.deepEqual(picker.parseColor('rgb(255 0 0 / 50%)'), { r: 255, g: 0, b: 0, a: 0.5 });
  assert.equal(picker.parseColor('红色').r, 255);
  assert.deepEqual(picker.parseColor('hsla(120, 100%, 50%, 0.25)'), { r: 0, g: 255, b: 0, a: 0.25 });
  assert.throws(() => picker.parseColor('not-a-color'), /无法识别/);

  const formatted = picker.formatColor('#336699');
  assert.equal(formatted.hex, '#336699');
  assert.equal(formatted.rgb, 'rgb(51, 102, 153)');
  assert.equal(formatted.rgba, 'rgba(51, 102, 153, 1)');
  assert.match(formatted.hsl, /^hsl\(210, 50%, 40%\)$/);
  assert.match(formatted.swiftUI, /^Color\(\.sRGB, red: 0\.200, green: 0\.400, blue: 0\.600, opacity: 1\)$/);
  assert.equal(formatted.css, '--color: #336699;');
  assert.ok(formatted.rows.some((row) => row.key === 'hex'));
  const full = picker.analyzeColor('#336699');
  assert.ok(full.palette.length >= 10);
  assert.equal(full.name, 'steelblue');

  const analysis = picker.analyzeColor({ r: 255, g: 0, b: 0, a: 1 });
  assert.equal(analysis.hex, '#FF0000');
  assert.ok(analysis.palette.some((item) => item.label === '互补色'));
  assert.equal(analysis.palette.find((item) => item.label === '互补色').hex, '#00FFFF');
});

test('picker: 完整 CSS 颜色库、中文别名与 Swift 最近色算法', () => {
  assert.deepEqual(picker.parseColor('雪白'), { r: 255, g: 250, b: 250, a: 1 });
  assert.deepEqual(picker.parseColor('珊瑚'), { r: 255, g: 127, b: 80, a: 1 });
  assert.deepEqual(picker.parseColor('rebeccapurple'), { r: 102, g: 51, b: 153, a: 1 });
  assert.deepEqual(picker.parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 });
  assert.equal(picker.parseColor('none').a, 0);

  assert.equal(picker.nearestColorName('#FF0000').name, 'red');
  assert.equal(picker.nearestColorName('#808080').name, 'gray');
  assert.equal(picker.nearestColorName('#008000').name, 'green');
  assert.equal(picker.nearestColorName('#00FF00').name, 'lime');
  assert.equal(picker.nearestColorName('#336699').name, 'steelblue');
  assert.ok(picker.nearestColorName('#ffffff').distance < 1);
});

test('picker: 屏幕录制权限 actions 与系统设置入口', async () => {
  const opened = [];
  const mac = picker({
    platform: 'darwin', dataDir: os.tmpdir(),
    storage: () => mockStorage({}),
    shell: { openExternal: async (url) => { opened.push(url); } }
  });
  const permission = await mac['picker.permission']();
  assert.equal(permission.platform, 'darwin');
  assert.equal(typeof permission.granted, 'boolean');
  assert.equal(permission.status, 'unknown');
  assert.equal(permission.requestable, true);
  assert.deepEqual(await mac['picker.openSettings'](), { opened: true });
  assert.equal(opened[0], 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');

  const linux = picker({ platform: 'linux', dataDir: os.tmpdir(), storage: () => mockStorage({}) });
  const unsupported = await linux['picker.permission']();
  assert.equal(unsupported.status, 'unsupported');
  assert.equal(unsupported.granted, true);
  assert.deepEqual(await linux['picker.openSettings'](), { opened: false, message: '屏幕录制权限仅 macOS 需要' });
});

test('picker: state/history 持久化与去重（含 alpha）', async () => {
  const storage = mockStorage({ color: '#c9a227', history: [], autoCopy: true });
  const actions = picker({
    platform: 'linux', dataDir: os.tmpdir(),
    storage: (name) => { assert.equal(name, 'picker'); return storage; }
  });
  const initial = await actions['picker.state']();
  assert.equal(initial.color, '#C9A227');
  assert.equal(initial.autoCopy, true);

  let state = await actions['picker.remember']({ color: '#FF8000' });
  assert.equal(state.history[0], '#FF8000');
  state = await actions['picker.remember']({ color: '#ff8000' });
  assert.equal(state.history.length, 1);
  state = await actions['picker.remember']({ color: '#33669980' });
  assert.equal(state.history.length, 2);
  assert.match(state.history[0], /^#336699/);

  state = await actions['picker.setAutoCopy']({ autoCopy: false });
  assert.equal(state.autoCopy, false);
  state = await actions['picker.setColor']({ color: '#abcd' });
  assert.equal(state.color, '#AABBCCDD');
  state = await actions['picker.clearHistory']();
  assert.deepEqual(state.history, []);

  const analysis = await actions['picker.analyze']({ color: '#336699' });
  assert.equal(analysis.hex, '#336699');
  await assert.rejects(() => actions['picker.sampler'](), /仅支持 macOS/);
});

test('image helper: 编译并导出 JPEG/HEIC（仅 macOS + swiftc）', { skip: process.platform !== 'darwin' || !fs.existsSync('/usr/bin/swiftc') }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sera-image-helper-'));
  try {
    const binary = path.join(dir, 'image-helper');
    execFileSync('/usr/bin/swiftc', ['-O', '-o', binary, path.join(__dirname, '..', 'Resources', 'image-helper.swift')], { timeout: 180000 });
    const input = path.join(dir, 'input.png');
    fs.writeFileSync(input, tinyPng());
    for (const format of ['jpeg', 'heic', 'tiff', 'gif', 'bmp']) {
      const output = path.join(dir, `out.${format === 'jpeg' ? 'jpg' : format}`);
      const stdout = execFileSync(binary, ['encode', input, output, format, '80', '1', 'none'], { encoding: 'utf8', timeout: 60000 });
      const meta = JSON.parse(stdout.trim().split('\n').pop());
      assert.equal(meta.format, format);
      assert.equal(meta.width, 1);
      assert.equal(meta.height, 1);
      assert.ok(fs.statSync(output).size > 0, format);
    }
    const targetOut = path.join(dir, 'target.jpg');
    const stdout = execFileSync(binary, ['compress', input, targetOut, 'jpeg', 'target', '80', '10', '0', 'none'], { encoding: 'utf8', timeout: 60000 });
    const meta = JSON.parse(stdout.trim().split('\n').pop());
    assert.equal(meta.format, 'jpeg');
    assert.equal(typeof meta.reached, 'boolean');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
