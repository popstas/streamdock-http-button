import { normalizeSlotSettings } from './lib/claude-wt/settings.mjs';
import { mountInspector, normalizedForm } from './lib/inspector.mjs';

mountInspector(normalizedForm(['slot', 'managerUrl'], normalizeSlotSettings));
