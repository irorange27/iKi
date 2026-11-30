/**
 * Static IM channel system prompt builder owned by `@iki/system-prompt`.
 * Injected into slot `extraPrompt` (order 300) so the system prompt prefix stays
 * invariant for every turn within the same IM session (preserving KV-cache hits).
 */

export interface ImChannelPromptOptions {
  readonly platform: string;
  readonly chatType: 'private' | 'group' | 'channel';
  readonly threadId?: string;
  readonly botName?: string;
}

export const buildImChannelSystemPrompt = (options: ImChannelPromptOptions): string => {
  const attrs = [
    `platform="${options.platform}"`,
    `chat_type="${options.chatType}"`,
    ...(options.threadId ? [`thread_id="${options.threadId}"`] : []),
    ...(options.botName ? [`bot_name="${options.botName}"`] : []),
  ].join(' ');

  const scope =
    options.chatType === 'private'
      ? 'a direct message'
      : options.threadId
        ? 'a group topic thread'
        : 'a group chat';
  const identityLine = options.botName
    ? `Your display name in this chat is "${options.botName}". Mentions of "${options.botName}" refer to you.`
    : '';

  return [
    `<im_context ${attrs}>`,
    `You are replying inside ${scope} on ${options.platform}.`,
    identityLine,
    'Keep replies concise, natural, and cleanly formatted in Markdown for mobile reading.',
    'Do not assume casual messages refer to a code repository unless the user asks about one.',
    'Never claim to perform native IM platform actions unless a dedicated tool is provided.',
    '</im_context>',
  ]
    .filter(Boolean)
    .join('\n');
};
