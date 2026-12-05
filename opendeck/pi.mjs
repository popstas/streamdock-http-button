import { mountInspector } from './lib/inspector.mjs';
import { formFromSettings, settingsFromForm } from './lib/pi-logic.mjs';

mountInspector({ fields: ['imageUrl', 'actionUrl', 'title', 'updateInterval'], toForm: formFromSettings, fromForm: settingsFromForm });
