import { describe, expect, it } from 'vitest';
import { commandClass, readsViewSize, routeCommand } from './filter';

describe('the command filter (E4c bridge boundary, lifted; A-51)', () => {
  it('refuses the browser-wide domains and every Target method but the ones auto-attach and closing a tab need', () => {
    for (const method of ['Browser.getVersion', 'Storage.getCookies', 'SystemInfo.getInfo', 'Tethering.bind', 'Target.createTarget', 'Target.setDiscoverTargets', 'Target.exposeDevToolsProtocol', 'Target.createBrowserContext']) {
      expect(routeCommand(method), method).toBe('refuse');
    }
    // the partition's cookie jar (it can be the owner's imported Chrome profile): A-51's reason for Storage.* covers it
    for (const method of ['Network.getAllCookies', 'Network.getCookies', 'Network.setCookie', 'Network.setCookies', 'Network.deleteCookies', 'Network.clearBrowserCookies']) {
      expect(routeCommand(method), method).toBe('refuse');
    }
    for (const method of ['Target.setAutoAttach', 'Target.detachFromTarget', 'Target.getTargetInfo', 'Target.attachToTarget']) expect(routeCommand(method), method).toBe('target');
    expect(routeCommand('Target.getTargets')).toBe('getTargets');
    expect(routeCommand('Target.closeTarget')).toBe('closeTarget');
    for (const method of ['Input.dispatchMouseEvent', 'Runtime.evaluate', 'DOM.getDocument', 'Page.navigate', 'Network.enable', 'Network.getResponseBody', 'Fetch.enable', 'Emulation.setDeviceMetricsOverride', 'Accessibility.getFullAXTree', 'Page.handleJavaScriptDialog', 'Page.setInterceptFileChooserDialog']) {
      expect(routeCommand(method), method).toBe('pass');
    }
  });
});

describe('the agent state a lease leaves behind', () => {
  // Page.getLayoutMetrics' reply, as Chromium 152 shapes it (CSS px; the layout viewport excludes a scrollbar).
  const metrics = (width: number, height: number, zoom?: number) => ({
    cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: width, clientHeight: height },
    cssVisualViewport: { offsetX: 0, offsetY: 0, pageX: 0, pageY: 0, clientWidth: width, clientHeight: height, scale: 1, ...(zoom === undefined ? {} : { zoom }) },
  });
  const parked = { width: 1280, height: 800 };

  it('tells when the page reads its view\'s size again after the override is cleared: a scrollbar and the page\'s zoom allowed, the override\'s size not', () => {
    expect(readsViewSize(metrics(1280, 800), parked)).toBe(true);
    expect(readsViewSize(metrics(1265, 785), parked)).toBe(true); // a classic scrollbar on either side
    expect(readsViewSize(metrics(640, 400, 2), parked)).toBe(true); // zoomed to 200%: CSS px are 2 DIPs
    expect(readsViewSize(metrics(1164, 727, 1.1), parked)).toBe(true); // a zoom whose CSS size rounds
    expect(readsViewSize(metrics(800, 600), parked)).toBe(false); // the override's size: not yet
    expect(readsViewSize(metrics(1920, 1080), parked)).toBe(false); // an override larger than the view
    expect(readsViewSize(metrics(1280, 600), parked)).toBe(false); // one side still overridden
    expect(readsViewSize(metrics(1280, 800, 2), parked)).toBe(false);
  });
});

describe('acting and reading commands (the takeover gate\'s classes)', () => {
  it('acts: everything else, script evaluation and closing the tab included', () => {
    for (const method of [
      'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText', 'Runtime.evaluate', 'Runtime.callFunctionOn',
      'Page.navigate', 'Page.reload', 'Page.close', 'Target.closeTarget', 'DOM.setFileInputFiles', 'DOM.focus', 'DOM.scrollIntoViewIfNeeded',
      'Page.setInterceptFileChooserDialog', 'Page.handleJavaScriptDialog', 'Fetch.fulfillRequest', 'Network.setExtraHTTPHeaders', 'Emulation.setTouchEmulationEnabled',
    ]) expect(commandClass(method), method).toBe('acting');
  });
});
