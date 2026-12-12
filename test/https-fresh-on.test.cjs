'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { URL } = require('node:url');

const source = fs.readFileSync(require.resolve('../dist/main.js'), 'utf8');

function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `无法提取源码段：${start}`);
  return source.slice(from, to);
}

function loadRequestFunctions(requests) {
  const https = {
    request(options, onResponse) {
      const req = new EventEmitter();
      req.options = options;
      req.onResponse = onResponse;
      req.setTimeout = (ms, cb) => { req.timeout = { ms, cb }; return req; };
      req.write = () => {};
      req.end = () => { req.ended = true; };
      req.destroy = (error) => { req.destroyed = true; req.destroyError = error; };
      requests.push(req);
      return req;
    },
  };
  const context = {
    https,
    http: {},
    URL,
    keepAliveAgent: { freeSockets: {}, sockets: {} },
    resolveHost: async () => '127.0.0.1',
    withTransport: (response, transport) => { response.transport = transport; return response; },
    console,
  };
  vm.createContext(context);
  vm.runInContext([
    section('function isDeadSocket(', '// 返回包装对象：'),
    section('function httpsRequestFresh(', 'const send ='),
    section('function sendRequest(', 'function passthroughRequest('),
    section('function passthroughRequest(', '// 预热连接池：'),
  ].join('\n'), context);
  return context;
}

test('httpsRequestFresh 委托事件监听，并在幂等重试后重挂', () => {
  const requests = [];
  const { httpsRequestFresh } = loadRequestFunctions(requests);
  const wrapped = httpsRequestFresh({ method: 'GET' }, () => {}, () => {}, null);
  const socketEvents = [];
  const onSocket = (socket) => socketEvents.push(socket);

  assert.equal(typeof wrapped.on, 'function');
  assert.equal(typeof wrapped.once, 'function');
  assert.equal(typeof wrapped.addListener, 'function');
  assert.equal(typeof wrapped.removeListener, 'function');
  assert.equal(wrapped.on('socket', onSocket), wrapped);
  assert.equal(wrapped.addListener, wrapped.on);
  assert.equal(requests[0].listenerCount('socket'), 1);

  const retryable = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
  requests[0].emit('error', retryable);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].listenerCount('socket'), 1);

  const firstSocket = { id: 1 };
  const secondSocket = { id: 2 };
  requests[0].emit('socket', firstSocket);
  requests[1].emit('socket', secondSocket);
  assert.deepEqual(socketEvents, [firstSocket, secondSocket]);

  wrapped.removeListener('socket', onSocket);
  assert.equal(requests[1].listenerCount('socket'), 0);
});

test('HTTPS passthroughRequest 不抛 .on 错误，且重试后仍采集 connectMs/tlsMs', async () => {
  const requests = [];
  const { passthroughRequest } = loadRequestFunctions(requests);
  const pending = passthroughRequest(
    { method: 'GET' },
    new URL('https://example.test/v1/models'),
    {},
    null,
    1000,
    { proxy: '' },
    undefined,
  );
  await Promise.resolve();
  assert.equal(requests.length, 1);

  function connectAndHandshake(req, succeed) {
    const socket = new EventEmitter();
    socket.connecting = true;
    socket.remoteAddress = '127.0.0.1';
    req.emit('socket', socket);
    socket.emit('connect');
    socket.emit('secureConnect');
    if (!succeed) {
      req.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    } else {
      req.onResponse(Object.assign(new EventEmitter(), {
        statusCode: 200,
        headers: {},
        socket,
      }));
    }
  }

  connectAndHandshake(requests[0], false);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].listenerCount('socket'), 1);
  connectAndHandshake(requests[1], true);

  const response = await pending;
  assert.equal(response.statusCode, 200);
  assert.equal(typeof response.transport.connectMs, 'number');
  assert.equal(typeof response.transport.tlsMs, 'number');
});

test('toChineseError 映射宿主、内部及未知错误', () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(section('function toChineseError(', 'function statsForDisplay('), context);
  assert.equal(context.toChineseError(new Error('unknown method: plugin.invoke')), '宿主不支持该接口，自动压缩已禁用');
  assert.equal(context.toChineseError(new TypeError('upstreamReq.on is not a function')), '内部错误：接口调用失败');
  assert.equal(context.toChineseError(new Error('upstream timeout')), '上游响应超时');
  assert.equal(context.toChineseError(new Error('aborted')), '请求已取消');
  assert.equal(context.toChineseError(new Error('invalid_result')), '返回格式无效');
  assert.equal(context.toChineseError(Object.assign(new Error('HTTP 502'), { statusCode: 502 })), '上游服务端错误（502），请稍后重试');
  assert.equal(context.toChineseError(new Error('unexpected native failure')), '请求失败，请重试');
  assert.equal(context.toChineseError(new Error('磁盘配置格式无效，拒绝覆盖')), '磁盘配置格式无效，拒绝覆盖');
});
