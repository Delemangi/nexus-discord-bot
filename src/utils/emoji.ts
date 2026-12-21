const CUSTOM_EMOJI = /^<a?:\w{2,32}:(?<id>\d{17,20})>$/u;
const UNICODE_EMOJI = /^\p{RGI_Emoji}$/v;
// U+FE0F, which asks for the emoji form of a character.
const VARIATION_SELECTOR = '\u{FE0F}';

// A reaction's emoji, as discord.js gives it.
type ReactionEmoji = { id: null | string; name: null | string };

// The custom emoji ID in <:name:id>, if the text is one.
export const getCustomEmojiId = (text: string) =>
  CUSTOM_EMOJI.exec(text)?.groups?.['id'];

// Whether the text is a single Unicode emoji or a custom emoji.
export const isEmoji = (text: string) =>
  getCustomEmojiId(text) !== undefined ||
  UNICODE_EMOJI.test(text) ||
  // Also accept a missing or extra variation selector (⭐ and ⭐️).
  UNICODE_EMOJI.test(text.replaceAll(VARIATION_SELECTOR, '')) ||
  UNICODE_EMOJI.test(`${text}${VARIATION_SELECTOR}`);

// Whether a reaction uses the emoji. Custom emojis match by ID; Unicode
// emojis match with or without a variation selector (⭐ and ⭐️).
export const isSameEmoji = (reaction: ReactionEmoji, emoji: string) => {
  const customId = getCustomEmojiId(emoji);

  return customId === undefined
    ? reaction.id === null &&
        reaction.name?.replaceAll(VARIATION_SELECTOR, '') ===
          emoji.replaceAll(VARIATION_SELECTOR, '')
    : reaction.id === customId;
};
