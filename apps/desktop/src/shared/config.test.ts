import { describe, expect, it } from 'vitest';

import { deriveTcpUrl } from './config';

describe('deriveTcpUrl', () => {
  it('从 HTTP base URL 取主机并默认 8001', () => {
    expect(deriveTcpUrl('http://1.12.238.52')).toBe('1.12.238.52:8443');
  });

  it('保留主机名并支持自定义端口', () => {
    expect(deriveTcpUrl('https://chat.example.com', '9000')).toBe(
      'chat.example.com:9000',
    );
  });

  it('非法 URL 回退本机', () => {
    expect(deriveTcpUrl('not-a-url')).toBe('127.0.0.1:8443');
  });
});
