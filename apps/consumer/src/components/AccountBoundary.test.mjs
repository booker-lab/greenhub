import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

/** 손님이 글을 적는 화면 하나를 경계 안에 두고, 로그인을 바꿔 가며 적은 글이 남는지 본다. */
function openForm() {
  let user = null;
  const { load, mount } = createRenderer({
    'next-auth/react': { useSession: () => ({ data: user && { user } }) },
  });
  const { useState } = load('react');
  const AccountBoundary = load('@/components/AccountBoundary').default;
  function Form() {
    const [text, setText] = useState('');
    return { type: 'input', props: { value: text, onChange: setText }, key: undefined };
  }
  const view = mount(
    () => ({
      type: AccountBoundary,
      props: { children: { type: Form, props: {}, key: undefined } },
      key: undefined,
    }),
    {},
  );
  view.start();
  const input = () => view.nodes().find((node) => node.type === 'input').props;
  return {
    write: (text) => input().onChange(text),
    text: () => input().value,
    signIn(id, accessToken = `token-${id}`) {
      user = id && { id, accessToken };
      view.update({});
    },
  };
}

test('로그인하거나, 같은 손님의 로그인이 갱신되거나, 끝났다가 같은 계정으로 돌아오면 적던 것이 남는다', () => {
  const form = openForm();
  form.write('로그인 전에 적은 글');
  form.signIn('user-a');
  assert.equal(form.text(), '로그인 전에 적은 글');
  form.signIn('user-a', 'token-2');
  form.signIn(null);
  assert.equal(form.text(), '로그인 전에 적은 글');
  form.signIn('user-a');
  assert.equal(form.text(), '로그인 전에 적은 글');
});

test('다른 손님으로 바뀌면 화면을 새로 띄워 앞 손님이 적던 것이 남지 않는다', () => {
  for (const signedOutFirst of [false, true]) {
    const form = openForm();
    form.signIn('user-a');
    form.write('경기도 이천시 중리천로 1');
    if (signedOutFirst) form.signIn(null);
    form.signIn('user-b');
    assert.equal(form.text(), '');
    form.write('B가 적은 글');
    form.signIn('user-a');
    assert.equal(form.text(), '');
  }
});

test('모든 화면이 계정 경계 안에 있다', async () => {
  const providers = await readFile(new URL('../app/providers.tsx', import.meta.url), 'utf8');
  assert.match(providers, /<AccountBoundary>\{children\}<\/AccountBoundary>/);
});
