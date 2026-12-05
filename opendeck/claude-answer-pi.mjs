import { normalizeAnswerSettings } from './lib/claude-wt/settings.mjs';
import { mountInspector, normalizedForm } from './lib/inspector.mjs';

mountInspector(normalizedForm(['key', 'managerUrl'], normalizeAnswerSettings, { tidy: true }));
