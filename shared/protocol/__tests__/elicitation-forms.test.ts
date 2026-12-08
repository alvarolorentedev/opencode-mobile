import { describe, expect, it, vi } from 'vitest';
import { OpenCode } from '@opencode/client';
import { listPendingQuestions, rejectPendingQuestion, replyToPendingQuestion } from '@/shared/protocol/opencode/contracts/interactions';
import { handleProviderEvent } from '@/shared/protocol/opencode/event-dispatch';
import { formToQuestion } from '@/shared/protocol/opencode/v2/mappers';

function setup(sessionID = 'global', message: unknown = 'Preview: safe test operation') {
  const form = { id: 'frm_test', sessionID, title: 'Confirmation', metadata: { kind: 'mcp-elicitation', message }, fields: [{ key: 'approve', type: 'boolean' }] };
  const reply = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const list = vi.fn(async () => ({ data: [form] }));
  const client = {
    __opencode: { directory: '/project/non-default' },
    context: { formSession: new Map() },
    api: { form: { list }, session: { form: { reply, cancel } } },
  };
  return { form, client: client as never, list, reply, cancel };
}

describe('MCP forms', () => {
  it('lists and replies to a global form in its project location', async () => {
    const { client, list, reply } = setup();
    const requests = await listPendingQuestions(client);
    expect(list).toHaveBeenCalledWith({ location: { directory: '/project/non-default' } });
    expect(requests?.[0]).toMatchObject({ message: 'Preview: safe test operation', requiresMessage: true });
    await replyToPendingQuestion(client, 'frm_test', [['true']]);
    expect(reply).toHaveBeenCalledWith({ sessionID: 'global', formID: 'frm_test', answer: { approve: true } }, { headers: { 'x-opencode-directory': '%2Fproject%2Fnon-default' } });
  });

  it('cancels a global form in its project location', async () => {
    const { client, cancel } = setup();
    await rejectPendingQuestion(client, 'frm_test');
    expect(cancel).toHaveBeenCalledWith({ sessionID: 'global', formID: 'frm_test' }, { headers: { 'x-opencode-directory': '%2Fproject%2Fnon-default' } });
  });

  it('sends the encoded location on actual SDK HTTP requests', async () => {
    const paths: { path: string; directory: string | null }[] = [];
    const api = OpenCode.make({
      baseUrl: 'http://localhost:1234',
      fetch: async (input, init) => {
        const request = new Request(input, init);
        paths.push({ path: new URL(request.url).pathname, directory: request.headers.get('x-opencode-directory') });
        return new Response(null, { status: 204 });
      },
    });
    const fixture = setup();
    const client = {
      __opencode: { directory: '/project/with space' },
      context: { formSession: new Map([['frm_test', fixture.form]]) },
      api,
    } as never;
    await replyToPendingQuestion(client, 'frm_test', [['true']]);
    (client as { context: { formSession: Map<string, unknown> } }).context.formSession.set('frm_test', fixture.form);
    await rejectPendingQuestion(client, 'frm_test');
    expect(paths).toEqual([
      { path: '/api/session/global/form/frm_test/reply', directory: '%2Fproject%2Fwith%20space' },
      { path: '/api/session/global/form/frm_test', directory: '%2Fproject%2Fwith%20space' },
    ]);
  });

  it('retains normal session routing', async () => {
    const { client, reply, cancel } = setup('ses_real');
    await replyToPendingQuestion(client, 'frm_test', [['true']]);
    await rejectPendingQuestion(client, 'frm_test');
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ sessionID: 'ses_real' }), undefined);
    expect(cancel).toHaveBeenCalledWith({ sessionID: 'ses_real', formID: 'frm_test' }, undefined);
  });

  it('refuses to submit when the preview is missing, but permits cancellation', async () => {
    const { client, reply, cancel, form } = setup('global', '');
    expect(formToQuestion(form as never)).toMatchObject({ requiresMessage: true, message: undefined });
    await expect(replyToPendingQuestion(client, 'frm_test', [['true']])).rejects.toThrow('without its message');
    expect(reply).not.toHaveBeenCalled();
    await rejectPendingQuestion(client, 'frm_test');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('removes a global form on server cancellation without a session id', () => {
    let state = { global: [formToQuestion(setup().form as never)] };
    const actions = { setPendingQuestionsBySession: (update: (value: typeof state) => typeof state) => { state = update(state); } };
    handleProviderEvent({ type: 'form.cancelled', data: { id: 'frm_test' } } as never, actions as never);
    expect(state.global).toEqual([]);
  });
});
