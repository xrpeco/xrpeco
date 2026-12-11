import { isValidElement } from 'react';
import * as v from 'valibot';
import { describe, expect, test } from 'vite-plus/test';
import { agentEvent } from '../events.ts';
import { formatReply } from '../formatReply.tsx';

describe('agentEvent SSE frame validation', () => {
  test.each([
    { frame: { data: '{"id":1}', event: 'step' }, why: 'a step frame whose payload is not a step' },
    {
      frame: { data: '"hello"', event: 'mystery' },
      why: 'a frame with an event name the client does not know',
    },
  ])('$why is refused rather than shown', ({ frame }) => {
    expect(() => v.parse(agentEvent, frame)).toThrow();
  });

  // Without this, a schema that refuses every frame would pass the test above while the chat showed nothing.
  test('a step frame is read into its step, and a model chunk stays text', () => {
    expect(
      v.parse(agentEvent, {
        data: '{"args":{"prefecture":"熊本県"},"id":0,"name":"find_campaigns"}',
        event: 'step',
      }),
    ).toEqual({
      data: { args: { prefecture: '熊本県' }, id: 0, name: 'find_campaigns' },
      event: 'step',
    });
    expect(v.parse(agentEvent, { data: '{"id":1}', event: 'message' })).toEqual({
      data: '{"id":1}',
      event: 'message',
    });
  });
});

describe('formatReply', () => {
  test('renders **bold**, `code`, and known internal app routes as React elements', () => {
    const nodes = formatReply(
      'Open /relief to check **Layer 4** (`EscrowCancel`) or /c/amakusa-meals.',
    );

    const elements = nodes.filter((node) => isValidElement(node));

    expect(elements).toHaveLength(4);
    expect(elements[0]).toMatchObject({
      props: { children: '/relief', href: '/relief' },
      type: 'a',
    });
    expect(elements[1]).toMatchObject({ props: { children: 'Layer 4' }, type: 'strong' });
    expect(elements[2]).toMatchObject({ props: { children: 'EscrowCancel' }, type: 'code' });
    expect(elements[3]).toMatchObject({
      props: { children: '/c/amakusa-meals', href: '/c/amakusa-meals' },
      type: 'a',
    });
  });

  test('does not turn external URLs, unknown paths, or javascript URIs into links', () => {
    const nodes = formatReply(
      'See https://example.com/relief or /evil-path or javascript:/wallet or /admin.',
    );

    const links = nodes.filter((node) => isValidElement(node) && node.type === 'a');

    expect(links).toHaveLength(0);
  });
});
