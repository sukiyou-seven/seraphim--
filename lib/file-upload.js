const fs = require('node:fs');
const path = require('node:path');

const MAX_ROOTS = 100;
const MAX_ITEMS = 20000;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;

function planUpload(paths) {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_ROOTS)
    throw new Error('一次最多上传 100 个文件或文件夹');
  const names = new Set();
  const items = [];
  let skipped = 0;

  function visit(localPath, parts) {
    const info = fs.lstatSync(localPath);
    if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) { skipped++; return; }
    if (items.length >= MAX_ITEMS) throw new Error('一次最多上传 20000 个文件和目录');
    if (info.isDirectory()) {
      items.push({ kind: 'directory', localPath, parts });
      for (const name of fs.readdirSync(localPath).sort()) visit(path.join(localPath, name), [...parts, name]);
    } else {
      if (info.size > MAX_FILE_BYTES) throw new Error(`${parts.join('/')} 超过单文件 2 GiB 限制`);
      items.push({ kind: 'file', localPath, parts });
    }
  }

  for (const localPath of paths) {
    if (typeof localPath !== 'string' || !path.isAbsolute(localPath)) throw new Error('本地路径无效');
    const name = path.basename(localPath);
    if (!name || name === '.' || name === '..' || names.has(name)) throw new Error(`上传项名称重复或无效：${name}`);
    names.add(name);
    visit(localPath, [name]);
  }
  if (!items.length) throw new Error('所选内容没有可上传的普通文件或目录');
  return { roots: [...names], items, skipped };
}

function remotePath(directory, parts) {
  if (typeof directory !== 'string' || !directory.startsWith('/') || directory.length > 4096 ||
      directory.split('/').includes('..') || directory.includes('\0')) throw new Error('服务器路径无效');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('/') || part.includes('\0')))
    throw new Error('上传文件名称无效');
  const result = path.posix.join(directory, ...parts);
  if (result.length > 4096) throw new Error('服务器路径过长');
  return result;
}

// 同时进行的上传数。服务端已把数据传输移出全局锁，这里并发才能真正重叠。
const UPLOAD_CONCURRENCY = 6;

// 有限的并发池：出错后不再开始新任务，但已在途的请求会自然结束。
async function runPool(items, worker) {
  if (!items.length) return;
  let next = 0;
  let failure = null;
  const runners = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, items.length) }, async () => {
    while (!failure && next < items.length) {
      const item = items[next++];
      try { await worker(item); }
      catch (error) { if (!failure) failure = error; }
    }
  });
  await Promise.all(runners);
  if (failure) throw failure;
}

async function withContext(item, action) {
  try {
    await action(item);
  } catch (error) {
    throw new Error(`上传 ${item.parts.join('/')} 失败：${error.message}`, { cause: error });
  }
}

async function uploadPlan(plan, directory, overwrite, actions) {
  let files = 0, directories = 0, completed = 0;
  const total = plan.items.length;
  const advance = (item) => {
    completed++;
    actions.progress?.(completed, total, item.parts.join('/'));
  };
  const createDirectory = (item) => withContext(item, async () => {
    const destination = remotePath(directory, item.parts);
    try { await actions.mkdir(destination); }
    catch (error) {
      if (error.status !== 409 || !overwrite || !await actions.directoryExists(destination)) throw error;
    }
    directories++;
    advance(item);
  });
  const uploadFile = (item) => withContext(item, async () => {
    await actions.uploadFile(item.localPath, remotePath(directory, item.parts), overwrite);
    files++;
    advance(item);
  });

  // 父目录必须先于子目录创建：按层级依次推进，同一层并发。
  const byDepth = new Map();
  for (const item of plan.items) {
    if (item.kind !== 'directory') continue;
    const depth = item.parts.length;
    if (!byDepth.has(depth)) byDepth.set(depth, []);
    byDepth.get(depth).push(item);
  }
  for (const depth of [...byDepth.keys()].sort((a, b) => a - b)) {
    await runPool(byDepth.get(depth), createDirectory);
  }
  await runPool(plan.items.filter((item) => item.kind === 'file'), uploadFile);
  return { files, directories, skipped: plan.skipped };
}

module.exports = { planUpload, remotePath, uploadPlan };
