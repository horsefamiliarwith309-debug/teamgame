// Keep the account link for ownership, scoring and moderation only.
export const anonymousPlayer = Object.freeze({ nickname: '匿名玩家', avatar: '🎭', title: null, anonymous: true });

export function publicIdentity({ anonymous, nickname, avatar, title }) {
  return anonymous ? anonymousPlayer : { nickname, avatar, title };
}
