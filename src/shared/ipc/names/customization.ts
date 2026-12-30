// UX2-K: configured metadata only; no process launch, mutations or connection state.
export const commands = ['customization.inventory', 'customization.beside', 'customization.list', 'customization.change', 'customization.changing', 'customization.both' /* RW10 G11 */, 'customization.skillFile' /* UX wave U11: main reveals a listed skill's file */] as const;
export const events = [] as const;
// P4-AGG M4: configured servers' endpoints for main's catalog alone; never bridged (a URL may carry a secret).
export const mainOnlyCommands = ['customization.serverEndpoints', 'customization.look', 'customization.apply', 'customization.applyStop', 'customization.applyConnector', 'customization.applyVisit', 'customization.connectors', 'customization.options', 'customization.applied', 'customization.applyFiles', 'customization.applySettings', 'customization.applyMaws', 'customization.text' /* RW10 G11 */] as const;
