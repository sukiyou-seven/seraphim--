const fs = require('node:fs');
const QRCode = require('qrcode');

function electronApi() {
  try { return require('electron'); } catch { return null; }
}

function imageFromClipboard(ctx) {
  if (ctx.clipboard) return ctx.clipboard;
  const electron = electronApi();
  return electron && electron.clipboard ? electron.clipboard : null;
}

module.exports = function register(ctx = {}) {
  return {
    async 'qrcode.generate'(payload) {
      const text = String(payload.text ?? '');
      if (!text.trim()) throw new Error('内容是空的，二维码变不出信息来。');
      const level = ['L', 'M', 'Q', 'H'].includes(payload.level) ? payload.level : 'M';
      const size = Math.max(128, Math.min(2048, Math.round(Number(payload.size) || 768)));
      const margin = Math.max(0, Math.min(16, Math.round(Number(payload.margin ?? 4))));
      const dark = /^#[0-9a-f]{6}$/i.test(payload.foreground || '') ? payload.foreground : '#000000';
      const light = payload.transparent ? '#00000000' : (/^#[0-9a-f]{6}$/i.test(payload.background || '') ? payload.background : '#ffffff');
      let modules;
      try {
        modules = QRCode.create(text, { errorCorrectionLevel: level }).modules.size;
      } catch (error) {
        const message = String(error && error.message || error);
        if (/too big|too long|too large|overflow|amount of data|code length/i.test(message)) {
          throw new Error(`内容太长（${[...text].length} 个字符），当前纠错等级装不下。降低纠错等级或缩短内容。`);
        }
        throw new Error(`生成失败：${message}`);
      }
      const units = Math.max(1, Math.floor(size / (modules + margin * 2)));
      const actual = units * (modules + margin * 2);
      const options = {
        errorCorrectionLevel: level,
        width: actual,
        margin,
        color: { dark, light }
      };
      let dataUrl;
      let svg;
      try {
        dataUrl = await QRCode.toDataURL(text, options);
        svg = await QRCode.toString(text, {
          errorCorrectionLevel: level,
          width: actual,
          margin,
          color: { dark, light },
          type: 'svg'
        });
      } catch (error) {
        const message = String(error && error.message || error);
        if (/too big|too long|too large|overflow|amount of data|code length/i.test(message)) {
          throw new Error(`内容太长（${[...text].length} 个字符），当前纠错等级装不下。降低纠错等级或缩短内容。`);
        }
        throw new Error(`渲染二维码失败：${message}`);
      }
      return {
        dataUrl,
        svg,
        size,
        actualSize: actual,
        width: actual,
        height: actual,
        level,
        margin,
        modules,
        pixelsPerModule: units,
        length: [...text].length,
        bytes: Buffer.byteLength(text, 'utf8')
      };
    },
    async 'qrcode.copyImage'(payload) {
      const electron = electronApi();
      const nativeImage = electron && electron.nativeImage;
      if (!nativeImage) throw new Error('当前环境没有可用的图像 API，没法复制图像');
      const clipboard = imageFromClipboard(ctx);
      if (!clipboard || typeof clipboard.writeImage !== 'function') throw new Error('当前环境读不到剪贴板');
      const image = nativeImage.createFromDataURL(String(payload.dataUrl || ''));
      if (!image || image.isEmpty()) throw new Error('图像是空的，没法复制');
      clipboard.writeImage(image);
      return { copied: true };
    },
    async 'qrcode.saveFile'(payload) {
      if (!ctx.dialog || typeof ctx.dialog.showSaveDialog !== 'function') throw new Error('当前环境没有保存对话框');
      const format = payload.format === 'svg' || payload.format === 'txt' ? payload.format : 'png';
      const extension = format === 'txt' ? 'txt' : format;
      const suggested = String(payload.suggestedName || `qrcode.${extension}`);
      const filters = format === 'png'
        ? [{ name: 'PNG 图像', extensions: ['png'] }]
        : format === 'svg' ? [{ name: 'SVG 矢量图', extensions: ['svg'] }] : [{ name: '文本文件', extensions: ['txt'] }];
      const result = await ctx.dialog.showSaveDialog({ defaultPath: suggested, filters });
      if (!result || result.canceled || !result.filePath) return { saved: false, canceled: true, path: '' };
      if (format === 'png') {
        const raw = String(payload.dataUrl || '').replace(/^data:[^,]*,/, '');
        await fs.promises.writeFile(result.filePath, Buffer.from(raw, 'base64'));
      } else if (format === 'svg') {
        await fs.promises.writeFile(result.filePath, String(payload.svg || ''), 'utf8');
      } else {
        await fs.promises.writeFile(result.filePath, String(payload.content ?? ''), 'utf8');
      }
      return { saved: true, canceled: false, path: result.filePath };
    },
    async 'qrcode.readClipboard'() {
      const clipboard = imageFromClipboard(ctx);
      if (!clipboard) throw new Error('当前环境读不到剪贴板');
      if (typeof clipboard.readImage === 'function') {
        const image = clipboard.readImage();
        if (image && !image.isEmpty()) {
          const size = typeof image.getSize === 'function' ? image.getSize() : { width: 0, height: 0 };
          return { kind: 'image', dataUrl: image.toDataURL(), width: size.width, height: size.height };
        }
      }
      if (typeof clipboard.readText === 'function') {
        const text = await clipboard.readText();
        if (text) return { kind: 'text', text };
      }
      return { kind: 'empty' };
    },
    async 'qrcode.prepareImage'(payload) {
      const dataUrl = String(payload && payload.dataUrl || '');
      if (!dataUrl) throw new Error('没有图片可处理');
      const image = require('./image')(ctx);
      if (!image['image.normalize']) throw new Error('当前环境不支持图片格式转换');
      return image['image.normalize']({ dataUrl });
    },
    async 'qrcode.openExternal'(payload) {
      const url = String(payload.url || '').trim();
      let parsed;
      try { parsed = new URL(url); } catch { throw new Error('链接不合法，没法打开'); }
      const allowedSystemSettings = parsed.protocol === 'x-apple.systempreferences:';
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && !allowedSystemSettings) {
        throw new Error('只允许打开 http / https 链接或 macOS 系统设置');
      }
      if (allowedSystemSettings && !String(parsed.pathname || '').trim()) throw new Error('系统设置链接不完整');
      if (!ctx.shell || typeof ctx.shell.openExternal !== 'function') throw new Error('当前环境没法打开外部链接');
      await ctx.shell.openExternal(parsed.toString());
      return { opened: true };
    }
  };
};
