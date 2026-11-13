import type { RawGraph, RawLink, RawNode } from './Types';

/** Демо-данные в том же формате, что отдаёт бэк. Нужны, чтобы смотреть интерфейс без сервера. */
export function buildDemo(): RawGraph {
  const nodes: RawNode[] = [];
  const links: RawLink[] = [];
  const add = (n: RawNode) => nodes.push(n);
  const link = (source: string, target: string, label: string) => links.push({ source, target, label });

  const ROOT = 'github.com';
  add({ id: ROOT, label: ROOT, group: 'root', description: 'Основной домен исследования.' });

  // A
  for (const ip of ['140.82.121.3', '140.82.121.4']) {
    add({ id: ip, label: ip, group: 'ip' });
    link(ROOT, ip, 'A');
  }

  // MX
  const mx = 'github-com.mail.protection.outlook.com';
  add({ id: mx, label: `MX: ${mx} (prio:0)`, group: 'mx' });
  link(ROOT, mx, 'MX');
  for (const ip of ['52.101.50.10', '52.101.50.1', '52.101.42.14', '52.101.41.122']) {
    add({ id: ip, label: ip, group: 'ip' });
    link(mx, ip, 'A');
  }

  // NS
  const ns = ['dns1.p08.nsone.net', 'dns2.p08.nsone.net', 'dns3.p08.nsone.net', 'dns4.p08.nsone.net', 'ns-1283.awsdns-32.org', 'ns-421.awsdns-52.com'];
  ns.forEach((host, i) => {
    add({ id: host, label: `NS: ${host}`, group: 'ns' });
    link(ROOT, host, 'NS');
    const ip = `198.51.${44 + (i % 2)}.${8 + i * 8}`;
    add({ id: ip, label: ip, group: 'ip' });
    link(host, ip, 'A');
  });

  // SPF
  add({
    id: 'SPF_github.com', label: 'Политика SPF', group: 'security',
    title: 'v=spf1 ip4:192.30.252.0/22 include:_spf.google.com include:spf.protection.outlook.com -all',
    description: 'v=spf1 ip4:192.30.252.0/22 include:_spf.google.com include:spf.protection.outlook.com -all',
  });
  link(ROOT, 'SPF_github.com', 'TXT');
  for (const inc of ['_spf.google.com', 'spf.protection.outlook.com', 'mail.zendesk.com']) {
    add({ id: `spf_inc:${inc}`, label: inc, group: 'domain', title: `Доверенный почтовый провайдер: ${inc}` });
    link('SPF_github.com', `spf_inc:${inc}`, 'include');
  }
  add({ id: 'spf_sub:192.30.252.0/22', label: '192.30.252.0/22', group: 'ip', title: 'Разрешённая подсеть отправки' });
  link('SPF_github.com', 'spf_sub:192.30.252.0/22', 'allow_net');

  // Сервисы
  for (const s of ['google-site-verification', 'stripe-verification', 'atlassian-domain-verification', 'docusign', 'miro-verification', 'apple-domain-verification', 'facebook-domain-verification', 'openai-domain-verification']) {
    add({ id: `${s}_${ROOT}`, label: s, group: 'service', title: `${s}=…` });
    link(ROOT, `${s}_${ROOT}`, 'Verification');
  }

  // Поддомены
  add({ id: 'osint_root', label: 'Доменная структура (crt.sh)', group: 'subdomain', title: 'Поддомены из сертификатов' });
  link(ROOT, 'osint_root', 'OSINT');
  add({ id: 'folder_active', label: 'Активные поддомены (26)', group: 'subdomain' });
  link('osint_root', 'folder_active', 'sub');
  const subs = ['api', 'gist', 'raw', 'docs', 'status', 'support', 'education', 'lab', 'pages', 'cli', 'desktop', 'vscode', 'copilot', 'actions', 'packages', 'registry', 'maintainers', 'partner', 'skills', 'enterprise', 'resources', 'classroom', 'octoverse', 'stars', 'collector', 'render'];
  for (const s of subs) {
    add({ id: `${s}.${ROOT}`, label: `${s}.${ROOT}`, group: 'subdomain', title: `Активный поддомен. IP: 140.82.121.${3 + (s.length % 5)}` });
    link('folder_active', `${s}.${ROOT}`, 'Sub');
  }
  add({ id: 'folder_stale', label: 'Заброшенные активы (5)', group: 'stale' });
  link('osint_root', 'folder_stale', 'TXT');
  for (const s of ['old', 'beta-1', 'legacy', 'test-api', 'staging-2']) {
    add({ id: `${s}.${ROOT}`, label: `${s}.${ROOT}`, group: 'stale', title: 'Потенциально заброшенный поддомен. Рекомендуется аудит DNS-зон.' });
    link('folder_stale', `${s}.${ROOT}`, 'Stale');
  }

  // RIPEstat для первого IP
  const ip0 = '140.82.121.3';
  add({
    id: 'prefix:140.82.112.0/20', label: '140.82.112.0/20', group: 'prefix',
    details: { 'Префикс': '140.82.112.0/20', 'Анонсируется': 'да', 'Abuse-контакт': 'noc@github.com', 'Регистратор (RIR)': 'ARIN' },
  });
  link(ip0, 'prefix:140.82.112.0/20', 'Prefix');
  add({
    id: 'asn:36459', label: 'AS36459 GitHub, Inc.', group: 'asn',
    details: { ASN: 'AS36459', 'Организация': 'GITHUB - GitHub, Inc.', 'Апстримов (всего)': '12' },
  });
  link('prefix:140.82.112.0/20', 'asn:36459', 'ASN');
  add({ id: 'asn:1299', label: 'AS1299', group: 'asn', details: { ASN: 'AS1299' } });
  link('asn:36459', 'asn:1299', 'Upstream');
  add({ id: 'asn:3356', label: 'AS3356', group: 'asn', details: { ASN: 'AS3356' } });
  link('asn:36459', 'asn:3356', 'Upstream');
  add({
    id: 'geo:DE:Frankfurt am Main', label: 'Frankfurt am Main, DE', group: 'geo',
    details: { 'Страна': 'DE', 'Город': 'Frankfurt am Main', 'Координаты': '50.1169, 8.6837' },
  });
  link('prefix:140.82.112.0/20', 'geo:DE:Frankfurt am Main', 'Geo');

  // Связанный домен со своей структурой: получит второй ствол или лук
  const rel = 'githubusercontent.com';
  add({ id: rel, label: rel, group: 'domain', title: 'Связанный домен: пользовательский контент GitHub' });
  link(ROOT, rel, 'CNAME');
  for (const ip of ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153']) {
    add({ id: ip, label: ip, group: 'ip' });
    link(rel, ip, 'A');
  }
  for (const host of ['ns1.githubusercontent.com', 'ns2.githubusercontent.com']) {
    add({ id: host, label: `NS: ${host}`, group: 'ns' });
    link(rel, host, 'NS');
  }
  for (const s of ['raw', 'avatars', 'camo', 'objects']) {
    add({ id: `${s}.${rel}`, label: `${s}.${rel}`, group: 'subdomain' });
    link(rel, `${s}.${rel}`, 'Sub');
  }

  return {
    nodes,
    links,
    meta: { sources: { dns: { ok: true }, 'crt.sh': { ok: true, ms: 1200 }, ripestat: { ok: true, ms: 900 } } },
  };
}