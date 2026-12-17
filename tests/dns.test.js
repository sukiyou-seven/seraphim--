const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createDNS, normalizeStore } = require('../lib/dns');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sera-dns-'));
}

test('dns: 从旧版 db-manager 导入解析账号并隐藏密钥', () => {
  const dir = tempDir();
  const legacy = path.join(dir, 'settings.json');
  fs.writeFileSync(legacy, JSON.stringify({
    selectedOpsProfileID: 'p2',
    opsProfiles: [
      {
        id: 'p1', name: '阿里账号',
        dns: { provider: 'aliyun', aliKey: 'ali-id', aliSecret: 'ali-secret', pageSize: 50, defaultTTL: 600 },
        acme: { email: 'ops@example.com', keylength: 'ec-256' }
      },
      {
        id: 'p2', name: '腾讯账号',
        dns: { provider: 'tencent', tencentSecretId: 'tc-id', tencentSecretKey: 'tc-key' }
      }
    ]
  }));
  const dns = createDNS(path.join(dir, 'profiles.json'), { legacyFile: legacy });
  const list = dns.listProfiles();
  assert.equal(list.profiles.length, 2);
  assert.equal(list.selectedID, 'p2');
  const ali = list.profiles.find((item) => item.id === 'p1');
  assert.equal(ali.providerLabel, '阿里云 DNS');
  assert.equal(ali.hasSecret, true);
  assert.equal(ali.secret, undefined);
  assert.equal(ali.acmeEmail, 'ops@example.com');
  const tencent = list.profiles.find((item) => item.id === 'p2');
  assert.equal(tencent.provider, 'tencent');
  assert.equal(tencent.configured, true);

  // 编辑时留空密钥不应清掉已保存的值。
  dns.saveProfile({ id: 'p1', name: '阿里账号（改名）' });
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'profiles.json'), 'utf8'));
  assert.equal(stored.profiles.find((item) => item.id === 'p1').secret, 'ali-secret');
});

test('dns: 旧 Electron 单账号格式也能迁移', () => {
  const store = normalizeStore({ serverOne: { accessKeyId: 'id', secret: 'secret', provider: 'aliyun' } });
  assert.equal(store.profiles.length, 1);
  assert.equal(store.profiles[0].id, 'serverOne');
  assert.equal(store.selectedID, 'serverOne');
});

test('dns: 腾讯云 DNSPod 返回会归一化成解析页面使用的结构', async () => {
  const dir = tempDir();
  const calls = [];
  const requestJson = async ({ body, headers }) => {
    const payload = JSON.parse(body);
    calls.push({ action: headers['X-TC-Action'], payload, headers });
    if (headers['X-TC-Action'] === 'DescribeDomainList') {
      return { statusCode: 200, body: { Response: { RequestId: 'r1', DomainList: [
        { Name: 'example.com', GradeTitle: '免费版', RecordCount: 12, DomainId: 123 }
      ] } } };
    }
    if (headers['X-TC-Action'] === 'DescribeRecordList') {
      return { statusCode: 200, body: { Response: { RequestId: 'r2', RecordList: [
        { RecordId: 9, Name: '@', Type: 'A', Value: '1.2.3.4', TTL: 600, Status: 'ENABLE', Domain: 'example.com', Line: '默认' }
      ] } } };
    }
    throw new Error(`unexpected action ${headers['X-TC-Action']}`);
  };
  const dns = createDNS(path.join(dir, 'profiles.json'), { requestJson });
  dns.saveProfile({ name: '腾讯', provider: 'tencent', tencentSecretId: 'AKIDtest', tencentSecretKey: 'key-test' });
  const id = dns.activeID();

  const domains = await dns.call(id, 'DescribeDomains', {});
  assert.deepEqual(domains.Domains.Domain, [
    { DomainName: 'example.com', RecordCount: 12, VersionName: '免费版', DomainId: '123' }
  ]);
  assert.equal(calls[0].action, 'DescribeDomainList');
  assert.match(calls[0].headers.Authorization, /^TC3-HMAC-SHA256 Credential=AKIDtest\//);

  const records = await dns.call(id, 'DescribeDomainRecords', { DomainName: 'example.com' });
  assert.equal(calls[1].action, 'DescribeRecordList');
  assert.equal(calls[1].payload.Domain, 'example.com');
  assert.deepEqual(records.DomainRecords.Record, [
    { RecordId: '9', RR: '@', Type: 'A', Value: '1.2.3.4', TTL: 600, Priority: '', Status: 'ENABLE', DomainName: 'example.com', Line: '默认' }
  ]);
});
