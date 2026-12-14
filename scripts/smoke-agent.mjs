import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

async function* events(response) {
  assert.equal(response.status, 200);
  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const rows = buffer.split(/\r?\n/);
    buffer = rows.pop();
    for (const row of rows) if (row.startsWith('data: ')) yield JSON.parse(row.slice(6));
  }
}

async function read(response) {
  const result = [];
  for await (const event of events(response)) result.push(event);
  return result;
}

// Exercise the packaged HTTP API against a loopback model. The caller supplies
// a fresh profile directory and the private desktop token for the test server.
export async function checkPackagedAgent(request) {
  const calls = [];
  const model = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { messages } = JSON.parse(raw);
    calls.push(messages);
    const prompt = messages.filter(m => m.role === 'user').at(-1)?.content || '';
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.flushHeaders();
    if (prompt.includes('hold-for-abort')) return;
    const send = (delta, finish_reason = null) => {
      const data = { id: 'mock', object: 'chat.completion.chunk', model: 'mock', created: 1,
        choices: [{ index: 0, delta, finish_reason }] };
      res.write('data: ' + JSON.stringify(data) + '\n\n');
    };
    const tool = (name, args) => {
      send({ role: 'assistant', tool_calls: [{ id: 'call-1', index: 0, type: 'function',
        function: { name, arguments: JSON.stringify(args) } }] });
      send({}, 'tool_calls');
    };
    if (prompt.includes('plan-review-test') && !messages.some(m => m.role === 'tool')) {
      tool('set_plan', {
        goal: '核对数据并汇总',
        brief: { summary: '核对三张表格', deliverables: ['summary.txt'], compute: '本地', assumptions: [] },
        steps: [{ title: '检查表格', verification: '确认行数' },
          { title: '整合', verification: '确认列名' }, { title: '汇总', verification: '验证报告' }],
      });
    } else if (prompt.includes('format-choice-test') && !messages.some(m => m.role === 'tool')) {
      tool('ask_user', { question: '请选择汇总表格的导出格式', options: ['CSV', 'TSV'] });
    } else {
      send({ role: 'assistant', content: 'acknowledged-' });
      await delay(300);
      send({ content: 'result' });
      send({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const baseUrl = 'http://127.0.0.1:' + model.address().port + '/v1';
  const post = (endpoint, body, headers = {}) => request(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const run = (turn, content, session = 'local-workbench', context = turn) => post('/api/ai/stream', {
    profile: { provider: 'custom-openai', baseUrl, apiKey: 'mock-key', model: 'mock' },
    messages: [{ role: 'user', content }], agentConfig: { answerPolish: 'off' }, conversationContextId: context,
  }, { 'X-SSH-Session-Id': session, 'X-TRACE-Turn-Id': turn });
  const active = async id => (await request('/api/ai/active?conversationContextId=' + id)).json();
  try {
    const expired = await run(randomUUID(), 'stale', 'expired-session');
    assert.equal(expired.status, 409);
    assert.equal((await expired.json()).code, 'cluster_session_expired');
    const early = randomUUID();
    assert((await post('/api/ai/abort', { turnId: early })).ok);
    assert.equal((await read(await run(early, 'early'))).at(-1).content, '__CANCELLED__');
    assert.equal(calls.length, 0);

    const turn = randomUUID();
    const first = await run(turn, 'hi');
    const duplicate = await run(turn, 'hi');
    const [a, b] = await Promise.all([read(first), read(duplicate)]);
    assert.equal(a.at(-1).content, 'acknowledged-result');
    assert.deepEqual(a.at(-1), b.at(-1));
    assert.deepEqual(a.at(-1), (await read(await run(turn, 'hi'))).at(-1));
    assert.equal(calls.length, 1, 'network retry called the provider again');
    assert.equal((await run(turn, 'changed')).status, 409);

    const hold = randomUUID();
    const stalled = await run(hold, 'hold-for-abort');
    for (let i = 0; i < 120 && calls.length < 2; i++) await delay(100);
    assert.equal(calls.length, 2);
    const state = await active(hold);
    assert(state.running);
    await stalled.body.cancel();
    const conflict = await read(await run(randomUUID(), 'other', 'local-workbench', hold));
    assert.equal(conflict.at(-1).code, 'already_running');
    const replay = await request('/api/ai/stream/attach?requestId=' + state.requestId);
    assert((await post('/api/ai/abort', { turnId: hold })).ok);
    const result = await read(replay);
    assert.equal(result.at(-1).content, '__CANCELLED__');
    assert.equal(result.filter(e => ['done', 'error'].includes(e.type)).length, 1);
    assert.equal((await active(hold)).running, false);
    const follow = await read(await run(randomUUID(), 'can work again', 'local-workbench', hold));
    assert.equal(follow.at(-1).content, 'acknowledged-result');

    let reviewed = false;
    let ended;
    for await (const event of events(await run(randomUUID(), '完整分析三个表格 plan-review-test'))) {
      if (event.type === 'plan_review') {
        assert(!reviewed);
        assert.equal(event.steps.length, 3);
        assert((await post('/api/ai/plan-review', { id: event.id, action: 'cancel' })).ok);
        reviewed = true;
      }
      ended = event;
    }
    assert(reviewed);
    assert.equal(ended.type, 'done');
    assert.match(ended.content, /计划已被用户取消.*未执行/);
    assert.equal(calls.length, 4);

    const query = '参考技能「system:scientific-agent-skills/matplotlib」\nPlease confirm the selected template.';
    const selected = await read(await run(randomUUID(), query));
    assert(selected.some(e => e.type === 'tool_call' && e.name === 'read_skill'
      && e.args.filename === 'scientific-agent-skills/matplotlib'));
    assert(calls.at(-1).some(m => m.content?.includes('[REFERENCE ONLY] system:scientific-agent-skills/matplotlib')));

    const ask = randomUUID();
    const askQuery = '请让我选择表格格式 format-choice-test';
    const original = await read(await run(ask, askQuery));
    const retry = await read(await run(ask, askQuery));
    const question = original.find(e => e.type === 'ask');
    assert(question?.options?.includes('CSV'));
    assert.deepEqual(retry.find(e => e.type === 'ask'), question);
    assert.equal(retry.at(-1).content, '__ASK__');
    assert.equal(calls.length, 6);
    return { provider: 'loopback', calls: calls.length, retry: 'ok', detachAndAbort: 'ok',
      reviewCancel: 'ok', skillSelection: 'ok', replayQuestion: 'ok', expiredCluster: 'blocked' };
  } finally {
    model.closeAllConnections();
    model.close();
  }
}
