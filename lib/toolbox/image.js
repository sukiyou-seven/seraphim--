'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

let electron = null;
try { electron = require('electron'); } catch { /* 测试环境 */ }
const nativeImage = electron && electron.nativeImage;

const FORMATS = ['png', 'jpeg', 'webp', 'heic', 'avif', 'tiff', 'gif', 'bmp', 'ico'];
const MIME = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  heic: 'image/heic',
  avif: 'image/avif',
  tiff: 'image/tiff',
  gif: 'image/gif',
  bmp: 'image/bmp',
  ico: 'image/x-icon'
};

function normalizeFormat(input) {
  let format = String(input || 'png').trim().toLowerCase();
  if (format === 'jpg') format = 'jpeg';
  if (format === 'tif') format = 'tiff';
  if (!FORMATS.includes(format)) throw new Error(`不支持的输出格式：${input}`);
  return format;
}

function mimeForFormat(format) {
  return MIME[normalizeFormat(format)] || 'application/octet-stream';
}

function extForFormat(format) {
  const normalized = normalizeFormat(format);
  return normalized === 'jpeg' ? 'jpg' : normalized;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('无效的图片数据');
  const match = /^data:([^;,]*)((?:;[^,]*)*?),(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('无效的图片数据');
  const mime = (match[1] || 'application/octet-stream').toLowerCase();
  const isBase64 = /;base64/i.test(match[2] || '');
  let buffer;
  try {
    buffer = isBase64 ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
  } catch {
    throw new Error('无效的图片数据');
  }
  if (!buffer.length) throw new Error('图片数据为空');
  return { mime, buffer };
}

function sniffFormat(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) return 'ico';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  const head = buffer.toString('ascii', 0, 6);
  if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'bmp';
  if ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0 && buffer[3] === 0x2a)) return 'tiff';
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'heic';
  }
  return null;
}

/**
 * 计算缩放后的宽高。
 * opts: { mode: 'width'|'height'|'percent'|'exact'|'longEdge', value, width, height, noUpscale }
 * 兼容旧版：只给 width/height 视为 exact。
 */
function computeResize(size, opts) {
  const width = Math.max(1, Math.round(Number(size.width) || 0));
  const height = Math.max(1, Math.round(Number(size.height) || 0));
  const options = opts || {};
  let mode = options.mode;
  if (!mode) mode = options.width && options.height ? 'exact' : (options.width ? 'width' : (options.height ? 'height' : 'percent'));

  let targetW = width;
  let targetH = height;
  const value = Number(options.value);
  if (mode === 'width') {
    const w = value > 0 ? value : Number(options.width);
    if (!(w > 0)) throw new Error('请输入有效的宽度');
    targetW = w;
    targetH = height * (w / width);
  } else if (mode === 'height') {
    const h = value > 0 ? value : Number(options.height);
    if (!(h > 0)) throw new Error('请输入有效的高度');
    targetH = h;
    targetW = width * (h / height);
  } else if (mode === 'percent') {
    const p = value > 0 ? value : Number(options.percent);
    if (!(p > 0)) throw new Error('请输入有效的缩放百分比');
    targetW = width * (p / 100);
    targetH = height * (p / 100);
  } else if (mode === 'longEdge') {
    const longEdge = value > 0 ? value : Number(options.longEdge);
    if (!(longEdge > 0)) throw new Error('请输入有效的长边像素');
    const factor = longEdge / Math.max(width, height);
    targetW = width * factor;
    targetH = height * factor;
  } else if (mode === 'exact') {
    targetW = Number(options.width) || width;
    targetH = Number(options.height) || height;
    if (!(targetW > 0) || !(targetH > 0)) throw new Error('请输入有效的宽度和高度');
  } else {
    throw new Error(`未知的缩放方式：${mode}`);
  }

  targetW = Math.max(1, Math.round(targetW));
  targetH = Math.max(1, Math.round(targetH));
  if (options.noUpscale) {
    const factor = Math.min(1, width / targetW, height / targetH);
    if (factor < 1) {
      targetW = Math.max(1, Math.round(targetW * factor));
      targetH = Math.max(1, Math.round(targetH * factor));
    }
  }
  const cap = 30000;
  targetW = Math.min(cap, targetW);
  targetH = Math.min(cap, targetH);
  return { width: targetW, height: targetH, scale: targetW / width };
}

function encodeBase64Text(buffer, options) {
  const opts = options || {};
  const base64 = buffer.toString('base64');
  const mime = opts.mime || 'application/octet-stream';
  if (opts.asDataUrl) {
    return `data:${mime};base64,${base64}`;
  }
  if (opts.lineWrap) {
    const lines = [];
    for (let i = 0; i < base64.length; i += 76) lines.push(base64.slice(i, i + 76));
    return lines.join('\n');
  }
  return base64;
}

function decodeBase64Text(input) {
  if (typeof input !== 'string') throw new Error('请粘贴 Base64 内容');
  let text = input.trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")) || (text.startsWith('`') && text.endsWith('`'))) {
    text = text.slice(1, -1).trim();
  }
  let mime = null;
  const dataUrlMatch = /^data:([^;,]*)(?:;[^,]*)?;base64,/i.exec(text);
  if (dataUrlMatch) {
    mime = (dataUrlMatch[1] || '').toLowerCase() || null;
    text = text.slice(dataUrlMatch[0].length);
  } else {
    const idx = text.indexOf('base64,');
    if (idx >= 0 && /^data:/i.test(text.slice(0, idx))) {
      text = text.slice(idx + 7);
    }
  }
  text = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (text.length % 4 === 1) text = text.slice(0, -1);
  const pad = (4 - (text.length % 4)) % 4;
  text = text + '='.repeat(pad);
  if (!text.replace(/=/g, '')) throw new Error('Base64 内容为空');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error('这段内容不是有效的 Base64');
  const buffer = Buffer.from(text, 'base64');
  if (!buffer.length) throw new Error('Base64 内容为空');
  return { buffer, base64: text, mime };
}

/* ---------- Swift / ImageIO 辅助程序（WebP/HEIC 等格式与目标体积压缩） ---------- */

const helperCache = new Map();

function helperBinaryPath(ctx) {
  return path.join(ctx.dataDir, 'cores', 'image-helper');
}

function helperSourcePath(ctx) {
  const candidates = [];
  if (ctx?.app?.isPackaged && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'Resources', 'image-helper.swift'));
  }
  candidates.push(path.join(__dirname, '..', '..', 'Resources', 'image-helper.swift'));
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

function runCommand(command, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeout || 180000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || '').trim().split('\n').filter(Boolean).pop();
        reject(new Error(detail || err.message));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function ensureImageHelper(ctx) {
  if (!ctx || ctx.platform !== 'darwin') {
    return Promise.reject(new Error('该格式需要 macOS 系统编码支持'));
  }
  const binary = helperBinaryPath(ctx);
  const source = helperSourcePath(ctx);
  const cached = helperCache.get(binary);
  if (cached) return cached;
  const promise = (async () => {
    const sourceTime = fs.existsSync(source) ? fs.statSync(source).mtimeMs : 0;
    const binaryTime = fs.existsSync(binary) ? fs.statSync(binary).mtimeMs : 0;
    if (binaryTime && binaryTime >= sourceTime) return binary;
    if (!fs.existsSync(source)) throw new Error('缺少 image-helper.swift 辅助程序源文件');
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    try {
      await runCommand('swiftc', ['-O', '-o', binary, source], 180000);
    } catch (err) {
      const message = /ENOENT/.test(err.message || '') ? '未找到 swiftc，请安装 Xcode 命令行工具' : err.message;
      throw new Error(`图片辅助程序编译失败：${message}`);
    }
    return binary;
  })();
  helperCache.set(binary, promise);
  promise.catch(() => helperCache.delete(binary));
  return promise;
}

function parseHelperOutput(stdout) {
  const line = String(stdout || '').trim().split('\n').filter(Boolean).pop() || '';
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`图片辅助程序返回了无法解析的结果：${line.slice(0, 120)}`);
  }
}

/**
 * helper 输入：{ buffer, format, quality, maxDimension, background }
 * 返回 { buffer, width, height, bytes, quality, format }。
 */
async function helperEncode(ctx, options) {
  const binary = await ensureImageHelper(ctx);
  const format = normalizeFormat(options.format);
  const quality = clamp(Number(options.quality) || 85, 1, 100);
  const maxDimension = Math.max(0, Math.round(Number(options.maxDimension) || 0));
  const background = options.background || null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seraphim-img-'));
  try {
    const input = path.join(dir, 'input');
    const output = path.join(dir, `output.${extForFormat(format)}`);
    fs.writeFileSync(input, options.buffer);
    const stdout = await runCommand(binary, ['encode', input, output, format, String(quality), String(maxDimension), background || 'none']);
    const meta = parseHelperOutput(stdout);
    const buffer = fs.readFileSync(output);
    return {
      buffer,
      width: meta.width,
      height: meta.height,
      bytes: meta.bytes || buffer.length,
      quality: meta.quality,
      format
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * helper 输入：{ buffer, format, mode, quality, targetBytes, maxDimension, background }
 * 返回 { buffer, width, height, bytes, quality, reached, format }。
 */
async function helperCompress(ctx, options) {
  const binary = await ensureImageHelper(ctx);
  const format = normalizeFormat(options.format);
  const mode = options.mode === 'target' ? 'target' : 'quality';
  const quality = clamp(Number(options.quality) || 85, 1, 100);
  const targetBytes = Math.max(0, Math.round(Number(options.targetBytes) || 0));
  const maxDimension = Math.max(0, Math.round(Number(options.maxDimension) || 0));
  const background = options.background || null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seraphim-img-'));
  try {
    const input = path.join(dir, 'input');
    const output = path.join(dir, `output.${extForFormat(format)}`);
    fs.writeFileSync(input, options.buffer);
    const stdout = await runCommand(binary, [
      'compress', input, output, format, mode, String(quality), String(targetBytes), String(maxDimension), background || 'none'
    ]);
    const meta = parseHelperOutput(stdout);
    const buffer = fs.readFileSync(output);
    return {
      buffer,
      width: meta.width,
      height: meta.height,
      bytes: meta.bytes || buffer.length,
      quality: meta.quality,
      reached: Boolean(meta.reached),
      format
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ---------- Electron nativeImage 编解码 ---------- */

function requireNativeImage() {
  if (!nativeImage) throw new Error('当前环境缺少 Electron nativeImage');
  return nativeImage;
}

function decodeImage(dataUrl) {
  const image = requireNativeImage().createFromDataURL(dataUrl);
  if (!image || image.isEmpty()) throw new Error('无法解析这张图片');
  return image;
}

function imageToDataUrl(image, format, quality) {
  const normalized = normalizeFormat(format);
  const q = clamp(Math.round(Number(quality) || 85), 1, 100);
  if (normalized === 'jpeg') return image.toJPEG(q);
  if (normalized === 'png') return image.toPNG();
  throw new Error(`nativeImage 不支持导出 ${normalized.toUpperCase()}`);
}

function dataUrlBytes(dataUrl) {
  const idx = dataUrl.indexOf(',');
  if (idx < 0) return 0;
  const base64 = dataUrl.slice(idx + 1);
  const padding = base64.endsWith('==') ? 2 : (base64.endsWith('=') ? 1 : 0);
  return Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
}

function resultFromBuffer(buffer, format, width, height) {
  const normalized = normalizeFormat(format);
  const dataUrl = `data:${mimeForFormat(normalized)};base64,${buffer.toString('base64')}`;
  return {
    dataUrl,
    size: buffer.length,
    bytes: buffer.length,
    format: normalized,
    width,
    height
  };
}

function nativeCompressJpeg(image, payload) {
  const targetBytes = Math.max(0, Math.round(Number(payload.targetBytes) || 0));
  const mode = payload.mode === 'target' ? 'target' : 'quality';
  const quality = clamp(Math.round(Number(payload.quality) || 85), 1, 100);
  if (mode === 'quality') {
    const buffer = Buffer.from(image.toJPEG(quality), 'base64');
    return { buffer, quality, reached: true };
  }
  if (targetBytes <= 0) {
    const buffer = Buffer.from(image.toJPEG(quality), 'base64');
    return { buffer, quality, reached: true };
  }
  let low = 1;
  let high = 100;
  let best = null;
  let smallest = null;
  for (let i = 0; i < 7 && low <= high; i += 1) {
    const mid = Math.floor((low + high) / 2);
    const buffer = Buffer.from(image.toJPEG(mid), 'base64');
    if (!smallest || buffer.length < smallest.buffer.length) smallest = { buffer, quality: mid };
    if (buffer.length <= targetBytes) {
      best = { buffer, quality: mid };
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const chosen = best || smallest;
  return { buffer: chosen.buffer, quality: chosen.quality, reached: Boolean(best) };
}

function nativeCompressPng(image, payload, size) {
  const targetBytes = Math.max(0, Math.round(Number(payload.targetBytes) || 0));
  const mode = payload.mode === 'target' ? 'target' : 'quality';
  const full = Buffer.from(image.toPNG(), 'base64');
  if (mode === 'quality' || targetBytes <= 0 || full.length <= targetBytes) {
    return { buffer: full, quality: 1, reached: mode === 'quality' || targetBytes <= 0 || full.length <= targetBytes, width: size.width, height: size.height };
  }
  let low = 0.05;
  let high = 1;
  let best = null;
  let smallest = { buffer: full, width: size.width, height: size.height };
  for (let i = 0; i < 10; i += 1) {
    const mid = (low + high) / 2;
    const w = Math.max(1, Math.round(size.width * mid));
    const h = Math.max(1, Math.round(size.height * mid));
    const resized = image.resize({ width: w, height: h, quality: 'best' });
    const buffer = Buffer.from(resized.toPNG(), 'base64');
    if (buffer.length < smallest.buffer.length) smallest = { buffer, width: w, height: h };
    if (buffer.length <= targetBytes) {
      best = { buffer, width: w, height: h };
      low = mid;
    } else {
      high = mid;
    }
    if (high - low < 0.01) break;
  }
  const chosen = best || smallest;
  return { buffer: chosen.buffer, quality: 1, reached: Boolean(best), width: chosen.width, height: chosen.height };
}

function buildIco(entries) {
  const list = (entries || []).filter((entry) => entry && entry.buffer && entry.buffer.length);
  if (!list.length) throw new Error('ICO 至少需要一个图像条目');
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(list.length, 4);
  const dir = Buffer.alloc(16 * list.length);
  let offset = 6 + dir.length;
  list.forEach((entry, index) => {
    const size = Math.max(1, Math.round(Number(entry.size) || 256));
    const pos = index * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, pos);
    dir.writeUInt8(size >= 256 ? 0 : size, pos + 1);
    dir.writeUInt8(0, pos + 2);
    dir.writeUInt8(0, pos + 3);
    dir.writeUInt16LE(1, pos + 4);
    dir.writeUInt16LE(32, pos + 6);
    dir.writeUInt32LE(entry.buffer.length, pos + 8);
    dir.writeUInt32LE(offset, pos + 12);
    offset += entry.buffer.length;
  });
  return Buffer.concat([header, dir, ...list.map((entry) => entry.buffer)]);
}

function encodeIco(image) {
  const sizes = [16, 32, 48, 256];
  const entries = sizes.map((size) => {
    const resized = image.resize({ width: size, height: size, quality: 'best' });
    return { size, buffer: Buffer.from(resized.toPNG(), 'base64') };
  });
  return buildIco(entries);
}

async function convertBuffer(ctx, options) {
  const format = normalizeFormat(options.format);
  const quality = clamp(Number(options.quality) || 85, 1, 100);
  const maxDimension = Math.max(0, Math.round(Number(options.maxDimension) || 0));
  const background = options.background || null;
  if (format === 'ico') {
    const image = decodeImage(options.dataUrl);
    const buffer = encodeIco(image);
    return { buffer, width: 256, height: 256, bytes: buffer.length, quality: 1, format: 'ico' };
  }
  const useNative = ['png', 'jpeg'].includes(format) && !background && !maxDimension;
  if (useNative) {
    const image = decodeImage(options.dataUrl);
    const buffer = Buffer.from(imageToDataUrl(image, format, quality), 'base64');
    const size = image.getSize();
    return { buffer, width: size.width, height: size.height, bytes: buffer.length, quality, format };
  }
  const parsed = options.buffer ? { buffer: options.buffer } : parseDataUrl(options.dataUrl);
  return helperEncode(ctx, { buffer: parsed.buffer, format, quality, maxDimension, background });
}

function buildRegister(ctx) {
  function toolError(prefix, err) {
    return new Error(`${prefix}：${err && err.message ? err.message : err}`);
  }

  async function encodeSelection(payload) {
    const format = normalizeFormat(payload.format || 'png');
    const quality = payload.quality !== undefined ? payload.quality : payload.jpegQuality;
    const wantsBackground = Boolean(payload.background);
    if (format === 'ico') {
      const image = decodeImage(payload.dataUrl);
      const buffer = encodeIco(image);
      return { result: { ...resultFromBuffer(buffer, 'ico', 256, 256), qualityUsed: 1 } };
    }
    if (['png', 'jpeg'].includes(format) && !wantsBackground) {
      const image = decodeImage(payload.dataUrl);
      const dataUrl = imageToDataUrl(image, format, quality);
      const info = image.getSize();
      return {
        dataUrl,
        size: dataUrlBytes(dataUrl),
        bytes: dataUrlBytes(dataUrl),
        width: info.width,
        height: info.height,
        format
      };
    }
    const parsed = parseDataUrl(payload.dataUrl);
    let result;
    try {
      result = await convertBuffer(ctx, {
        buffer: parsed.buffer,
        format,
        quality,
        background: payload.background || null,
        maxDimension: payload.maxDimension || 0
      });
    } catch (err) {
      throw toolError(`无法转换为 ${format.toUpperCase()}`, err);
    }
    return resultFromBuffer(result.buffer, format, result.width, result.height);
  }

  return {
    async 'image.info'(payload) {
      const dataUrl = payload && payload.dataUrl;
      const parsed = parseDataUrl(dataUrl);
      const image = decodeImage(dataUrl);
      const size = image.getSize();
      const format = sniffFormat(parsed.buffer);
      return {
        width: size.width,
        height: size.height,
        aspect: size.height ? size.width / size.height : 1,
        bytes: dataUrlBytes(image.toPNG()),
        fileBytes: parsed.buffer.length,
        format: format || parsed.mime.replace(/^image\//, '') || 'unknown',
        mime: parsed.mime
      };
    },

    async 'image.normalize'(payload) {
      const dataUrl = payload && payload.dataUrl;
      const parsed = parseDataUrl(dataUrl);
      const format = sniffFormat(parsed.buffer);
      try {
        const image = decodeImage(dataUrl);
        const size = image.getSize();
        return {
          dataUrl,
          width: size.width,
          height: size.height,
          format: format || parsed.mime.replace(/^image\//, '') || 'unknown',
          mime: parsed.mime,
          bytes: parsed.buffer.length,
          converted: false
        };
      } catch {
        try {
          const out = await helperEncode(ctx, {
            buffer: parsed.buffer,
            format: 'png',
            quality: 100,
            maxDimension: 0,
            background: null
          });
          return {
            dataUrl: `data:image/png;base64,${out.buffer.toString('base64')}`,
            width: out.width,
            height: out.height,
            format: format || parsed.mime.replace(/^image\//, '') || 'unknown',
            mime: parsed.mime,
            bytes: parsed.buffer.length,
            converted: true
          };
        } catch (error) {
          throw new Error(`无法解析这张图片：${error.message}`);
        }
      }
    },

    async 'image.resize'(payload) {
      const image = decodeImage(payload.dataUrl);
      const info = image.getSize();
      const target = computeResize(info, payload);
      const format = normalizeFormat(payload.format || 'png');
      const quality = payload.quality !== undefined ? payload.quality : payload.jpegQuality;
      if (!['png', 'jpeg'].includes(format) || payload.background) {
        const parsed = parseDataUrl(payload.dataUrl);
        try {
          const preResized = image.resize({ width: target.width, height: target.height, quality: 'best' });
          const out = await helperEncode(ctx, {
            buffer: Buffer.from(preResized.toPNG(), 'base64'),
            format,
            quality,
            maxDimension: 0,
            background: payload.background || null
          });
          return {
            result: {
              ...resultFromBuffer(out.buffer, format, out.width, out.height),
              originalWidth: info.width,
              originalHeight: info.height
            }
          };
        } catch (err) {
          throw toolError(`无法输出 ${format.toUpperCase()}`, err);
        }
      }
      const smoothingQuality = { smooth: 'good', high: 'best', pixel: 'good' }[payload.algorithm] || 'best';
      const resized = image.resize({ width: target.width, height: target.height, quality: smoothingQuality });
      const dataUrl = imageToDataUrl(resized, format, quality);
      return {
        result: {
          dataUrl,
          size: dataUrlBytes(dataUrl),
          bytes: dataUrlBytes(dataUrl),
          format,
          width: target.width,
          height: target.height,
          originalWidth: info.width,
          originalHeight: info.height
        }
      };
    },

    async 'image.crop'(payload) {
      const image = decodeImage(payload.dataUrl);
      const info = image.getSize();
      const x = Math.round(Number(payload.x) || 0);
      const y = Math.round(Number(payload.y) || 0);
      const width = Math.round(Number(payload.width !== undefined ? payload.width : payload.w) || 0);
      const height = Math.round(Number(payload.height !== undefined ? payload.height : payload.h) || 0);
      if (!(width > 0) || !(height > 0)) throw new Error('裁剪宽度和高度必须大于 0');
      const rect = {
        x: clamp(x, 0, info.width - 1),
        y: clamp(y, 0, info.height - 1),
        width: clamp(width, 1, info.width - clamp(x, 0, info.width - 1)),
        height: clamp(height, 1, info.height - clamp(y, 0, info.height - 1))
      };
      const format = normalizeFormat(payload.format || 'png');
      const cropped = image.crop(rect);
      if (!['png', 'jpeg'].includes(format) || payload.background) {
        const png = cropped.toPNG();
        try {
          const out = await helperEncode(ctx, {
            buffer: Buffer.from(png, 'base64'),
            format,
            quality: payload.quality,
            maxDimension: 0,
            background: payload.background || null
          });
          return {
            result: {
              ...resultFromBuffer(out.buffer, format, out.width, out.height),
              originalWidth: info.width,
              originalHeight: info.height
            }
          };
        } catch (err) {
          throw toolError(`无法输出 ${format.toUpperCase()}`, err);
        }
      }
      const dataUrl = imageToDataUrl(cropped, format, payload.quality);
      return {
        result: {
          dataUrl,
          size: dataUrlBytes(dataUrl),
          bytes: dataUrlBytes(dataUrl),
          format,
          width: rect.width,
          height: rect.height,
          originalWidth: info.width,
          originalHeight: info.height
        }
      };
    },

    async 'image.convert'(payload) {
      return { result: await encodeSelection(payload) };
    },

    async 'image.compress'(payload) {
      const format = normalizeFormat(payload.format || 'jpeg');
      const mode = payload.mode === 'target' ? 'target' : 'quality';
      const maxDimension = Math.max(0, Math.round(Number(payload.maxDimension) || 0));
      const parsed = parseDataUrl(payload.dataUrl);
      const image = decodeImage(payload.dataUrl);
      let working = image;
      let info = image.getSize();
      if (maxDimension > 0 && Math.max(info.width, info.height) > maxDimension) {
        const target = computeResize(info, { mode: 'longEdge', value: maxDimension });
        working = image.resize({ width: target.width, height: target.height, quality: 'best' });
        info = { width: target.width, height: target.height };
      }

      const useNative = ['png', 'jpeg'].includes(format) && !payload.background;
      if (useNative) {
        if (format === 'jpeg') {
          const out = nativeCompressJpeg(working, payload);
          return {
            result: {
              ...resultFromBuffer(out.buffer, format, info.width, info.height),
              qualityUsed: out.quality,
              reachedTarget: out.reached,
              targetBytes: mode === 'target' ? Math.max(0, Math.round(Number(payload.targetBytes) || 0)) : 0,
              mode
            }
          };
        }
        const out = nativeCompressPng(working, payload, info);
        return {
          result: {
            ...resultFromBuffer(out.buffer, format, out.width, out.height),
            qualityUsed: 1,
            reachedTarget: out.reached,
            targetBytes: mode === 'target' ? Math.max(0, Math.round(Number(payload.targetBytes) || 0)) : 0,
            mode
          }
        };
      }

      try {
        const out = await helperCompress(ctx, {
          buffer: parsed.buffer,
          format,
          mode,
          quality: payload.quality,
          targetBytes: payload.targetBytes,
          maxDimension,
          background: payload.background || null
        });
        return {
          result: {
            ...resultFromBuffer(out.buffer, format, out.width, out.height),
            qualityUsed: out.quality,
            reachedTarget: out.reached,
            targetBytes: mode === 'target' ? Math.max(0, Math.round(Number(payload.targetBytes) || 0)) : 0,
            mode
          }
        };
      } catch (err) {
        throw toolError(`无法压缩为 ${format.toUpperCase()}`, err);
      }
    },

    async 'image.base64.encode'(payload) {
      const parsed = parseDataUrl(payload.dataUrl);
      let buffer = parsed.buffer;
      let format = sniffFormat(buffer);
      let mime = parsed.mime && parsed.mime !== 'application/octet-stream' ? parsed.mime : (format ? mimeForFormat(format) : parsed.mime);
      if (payload.format) {
        const target = normalizeFormat(payload.format);
        const converted = await encodeSelection({
          dataUrl: payload.dataUrl,
          format: target,
          quality: payload.quality,
          background: payload.background || null
        });
        const outParsed = parseDataUrl(converted.dataUrl);
        buffer = outParsed.buffer;
        format = target;
        mime = mimeForFormat(target);
      }
      const text = encodeBase64Text(buffer, {
        mime,
        asDataUrl: payload.asDataUrl !== false,
        lineWrap: Boolean(payload.lineWrap)
      });
      return { text, bytes: buffer.length, mime, format: format || null, length: text.length };
    },

    async 'image.base64.decode'(payload) {
      const decoded = decodeBase64Text(payload.text);
      const format = sniffFormat(decoded.buffer);
      const mime = decoded.mime || (format ? mimeForFormat(format) : null);
      let check = null;
      if (format) {
        try {
          check = requireNativeImage().createFromBuffer(decoded.buffer);
        } catch {
          check = null;
        }
      }
      if (check && !check.isEmpty()) {
        const size = check.getSize();
        return {
          dataUrl: `data:${mime};base64,${decoded.buffer.toString('base64')}`,
          mime,
          format,
          bytes: decoded.buffer.length,
          width: size.width,
          height: size.height,
          raw: false
        };
      }
      if (!payload.allowRaw) {
        if (!mime || !format) throw new Error('这段 Base64 不是可识别的图片格式');
        throw new Error('这段 Base64 无法解码为图片');
      }
      return {
        dataUrl: `data:${mime || 'application/octet-stream'};base64,${decoded.buffer.toString('base64')}`,
        mime: mime || 'application/octet-stream',
        format: format || null,
        bytes: decoded.buffer.length,
        width: 0,
        height: 0,
        raw: true
      };
    },

    async 'image.pasteText'() {
      const text = await ctx.clipboard.readText();
      if (!text || !String(text).trim()) throw new Error('剪贴板里没有文本');
      return { text: String(text) };
    },

    async 'image.copy'(payload) {
      const image = decodeImage(payload.dataUrl);
      ctx.clipboard.writeImage(image);
      return { copied: true };
    },

    async 'image.paste'() {
      const image = ctx.clipboard.readImage();
      if (!image || image.isEmpty()) throw new Error('剪贴板里没有图片');
      const size = image.getSize();
      return {
        dataUrl: image.toDataURL(),
        width: size.width,
        height: size.height
      };
    },

    async 'image.capabilities'() {
      let swift = false;
      if (ctx.platform === 'darwin') {
        swift = ['/usr/bin/swiftc', '/Library/Developer/CommandLineTools/usr/bin/swiftc'].some((p) => fs.existsSync(p));
      }
      return {
        platform: ctx.platform,
        swift,
        swiftFormats: swift ? ['heic', 'avif', 'tiff', 'bmp', 'gif', 'webp', 'png', 'jpeg'] : ['png', 'jpeg', 'webp'],
        formats: FORMATS
      };
    }
  };
}

module.exports = buildRegister;
module.exports.FORMATS = FORMATS;
module.exports.normalizeFormat = normalizeFormat;
module.exports.mimeForFormat = mimeForFormat;
module.exports.extForFormat = extForFormat;
module.exports.sniffFormat = sniffFormat;
module.exports.buildIco = buildIco;
module.exports.extForFormat = extForFormat;
module.exports.parseDataUrl = parseDataUrl;
module.exports.sniffFormat = sniffFormat;
module.exports.computeResize = computeResize;
module.exports.encodeBase64Text = encodeBase64Text;
module.exports.decodeBase64Text = decodeBase64Text;
module.exports.dataUrlBytes = dataUrlBytes;
