import test from 'node:test';
import assert from 'node:assert/strict';
import { CodexAppClient } from '../src/index.js';

test('goal activation synchronizes selected settings before app-server can start its automatic turn', async () => {
  const client = new CodexAppClient({ codexCliBin: 'codex' });
  const calls: Array<{ method: string; params: Record<string, any> }> = [];
  client.request = async (method, params: any) => {
    calls.push({ method, params });
    if (method === 'thread/settings/update') return {};
    assert.equal(method, 'thread/goal/set');
    assert.equal(calls.at(-2)?.method, 'thread/settings/update');
    client.handleMessage(JSON.stringify({ method: 'turn/started', params: {
      threadId: 'goal', turn: { id: 'automatic', status: 'inProgress' },
    } }));
    return { goal: { threadId: 'goal', objective: params.objective ?? 'Continue', status: 'active' } };
  };
  client.waitForTurnResult = async () => ({ threadId: 'goal', turnId: 'automatic', status: 'completed', outputText: 'Done' });
  for (const objective of ['Start work', null]) {
    await client.startThreadGoal({ threadId: 'goal', origin: 'user', objective, turnSettings: {
      model: 'gpt-6-astra', effort: 'max', serviceTier: 'priority', cwd: '/workspace',
      collaborationMode: 'plan', approvalPolicy: 'never', sandboxMode: 'danger-full-access',
      developerInstructions: 'Keep the projected user context.',
    } });
    const settings = calls.at(-2)!.params;
    assert.equal(settings.model, 'gpt-6-astra');
    assert.equal(settings.effort, 'max');
    assert.equal(settings.serviceTier, 'priority');
    assert.equal(settings.approvalPolicy, 'never');
    assert.deepEqual(settings.sandboxPolicy, { type: 'dangerFullAccess' });
    assert.deepEqual(settings.collaborationMode, { mode: 'plan', settings: {
      model: 'gpt-6-astra', reasoning_effort: 'max', developer_instructions: 'Keep the projected user context.',
    } });
  }
});

test('a failed settings update cannot activate a goal with the wrong effort', async () => {
  const client = new CodexAppClient({ codexCliBin: 'codex' });
  const calls: string[] = [];
  client.request = async method => { calls.push(method); throw new Error('Settings unavailable'); };
  await assert.rejects(client.startThreadGoal({ threadId: 'goal', objective: 'Start work', turnSettings: {
    model: 'gpt-6-astra', effort: 'max',
  } }), /Settings unavailable/u);
  assert.deepEqual(calls, ['thread/settings/update']);
});
