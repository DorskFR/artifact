import { THEME_PREPAINT } from '@dorsk/tsumikit';
import type { Handle } from '@sveltejs/kit/hooks';

const PREPAINT = `<script>${THEME_PREPAINT}</script>`;

export const handle: Handle = ({ event, resolve }) =>
  resolve(event, {
    transformPageChunk: ({ html }) => html.replace('%artifact.prepaint%', PREPAINT),
  });
