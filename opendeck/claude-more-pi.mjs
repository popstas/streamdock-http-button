import { normalizeMoreSettings } from './lib/claude-wt/settings.mjs';
import { mountInspector, normalizedForm } from './lib/inspector.mjs';

mountInspector(normalizedForm(['managerUrl'], normalizeMoreSettings, { tidy: true }));
