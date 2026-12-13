import { describe, expect, it } from 'vitest';
import {
  MAWS_REPLY_PLUGIN,
  MAWS_REPLY_ROW,
  parseRelayedRecord,
  parseReplyRecord,
  RELAYED_PLUGIN,
  RELAYED_ROW,
  relayedHeaderText,
  REPLY_ROW,
  replyHeaderText,
} from './relayed';

describe('relayed subagent message helpers', () => {
  it('formats relayed and reply header texts', () => {
    expect(relayedHeaderText('Review the diff', 'Found two bugs.')).toBe('From subagent "Review the diff":\n\nFound two bugs.');
    expect(replyHeaderText('Review the diff', 'Check edge case 2.')).toBe('You replied to subagent "Review the diff":\n\nCheck edge case 2.');
  });

  it('parses a valid to-human.relayed transcript record and strips the stored header prefix', () => {
    const parsed = parseRelayedRecord({
      type: 'system',
      subtype: 'informational',
      content: 'From subagent "Review the diff":\n\nFound two bugs.',
      pluginRow: {
        plugin: RELAYED_PLUGIN,
        name: RELAYED_ROW,
        data: { from: 'Review the diff', agentId: 'a-1', type: 'reviewer' },
      },
    });
    expect(parsed).toEqual({
      text: 'Found two bugs.',
      from: 'Review the diff',
      agentId: 'a-1',
      agentType: 'reviewer',
    });
  });

  it('falls back to "a subagent" when from is absent and nulls missing optional metadata', () => {
    expect(
      parseRelayedRecord({
        type: 'system',
        subtype: 'informational',
        content: 'Hello',
        pluginRow: { plugin: RELAYED_PLUGIN, name: RELAYED_ROW, data: {} },
      }),
    ).toEqual({
      text: 'Hello',
      from: 'a subagent',
      agentId: null,
      agentType: null,
    });
  });

  it('recovers sender/recipient and strips the stored header when metadata lacks from/to', () => {
    expect(
      parseRelayedRecord({
        type: 'system',
        subtype: 'informational',
        content: 'From subagent "Audit auth":\n\nAll green.',
        pluginRow: { plugin: RELAYED_PLUGIN, name: RELAYED_ROW, data: {} },
      }),
    ).toEqual({
      text: 'All green.',
      from: 'Audit auth',
      agentId: null,
      agentType: null,
    });

    expect(
      parseReplyRecord({
        type: 'system',
        subtype: 'informational',
        content: 'You replied to subagent "Audit auth":\n\nThanks!',
        pluginRow: { plugin: RELAYED_PLUGIN, name: REPLY_ROW, data: {} },
      }),
    ).toEqual({
      id: null,
      text: 'Thanks!',
      to: 'Audit auth',
      agentId: null,
      replyTo: null,
    });
  });

  it('rejects wrong plugin, wrong name, empty content, or non-system records', () => {
    const base = {
      type: 'system',
      subtype: 'informational',
      content: 'Hello',
      pluginRow: { plugin: RELAYED_PLUGIN, name: RELAYED_ROW, data: { from: 'x' } },
    };
    expect(parseRelayedRecord({ ...base, pluginRow: { ...base.pluginRow, plugin: 'other' } })).toBeNull();
    expect(parseRelayedRecord({ ...base, pluginRow: { ...base.pluginRow, name: REPLY_ROW } })).toBeNull();
    expect(parseRelayedRecord({ ...base, content: '   ' })).toBeNull();
    expect(parseRelayedRecord({ ...base, type: 'assistant' })).toBeNull();
  });

  it('parses both to-human.reply and maws-tell.reply records and rejects spoofed plugins', () => {
    const terminalReply = parseReplyRecord({
      type: 'system',
      subtype: 'informational',
      content: 'You replied to subagent "Review the diff":\n\nPlease check tests too.',
      pluginRow: {
        plugin: RELAYED_PLUGIN,
        name: REPLY_ROW,
        data: { to: 'Review the diff', agentId: 'a-1', replyTo: 'u-1' },
      },
    });
    expect(terminalReply).toEqual({
      id: null,
      text: 'Please check tests too.',
      to: 'Review the diff',
      agentId: 'a-1',
      replyTo: 'u-1',
    });

    const desktopReply = parseReplyRecord({
      type: 'system',
      subtype: 'informational',
      content: 'You replied to subagent "Benchmark":\n\nFocus on perf.',
      pluginRow: {
        plugin: MAWS_REPLY_PLUGIN,
        name: MAWS_REPLY_ROW,
        data: { id: 'shared-rep-2', to: 'Benchmark', agentId: 'a-2', replyTo: 'u-2' },
      },
    });
    expect(desktopReply).toEqual({
      id: 'shared-rep-2',
      text: 'Focus on perf.',
      to: 'Benchmark',
      agentId: 'a-2',
      replyTo: 'u-2',
    });

    // Cross-plugin mismatch rejected
    expect(
      parseReplyRecord({
        type: 'system',
        subtype: 'informational',
        content: 'spoof',
        pluginRow: { plugin: 'other', name: REPLY_ROW, data: { to: 'x' } },
      }),
    ).toBeNull();
    expect(
      parseReplyRecord({
        type: 'system',
        subtype: 'informational',
        content: 'spoof',
        pluginRow: { plugin: RELAYED_PLUGIN, name: MAWS_REPLY_ROW, data: { to: 'x' } },
      }),
    ).toBeNull();
  });
});
