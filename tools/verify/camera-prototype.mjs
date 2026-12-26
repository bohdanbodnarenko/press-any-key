// Translation for the prototype's existing debug API. The shipping page needs only PAGE-HOOKS.md.
export function isCameraPrototype(url) {
  return new URL(url).pathname.endsWith('/proto/camera/index.html');
}

export function installCameraPrototypeAdapter() {
  addEventListener('DOMContentLoaded', () => {
    const demo = globalThis.cameraDemo;
    if (globalThis.pressAnyKeyVerify || !demo?.stops?.length) return;
    const { camera, navigation, stops } = demo;
    const canvas = document.querySelector('canvas');
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const position = () => navigation.current().at(-1)?.id;

    function findColor(image, hex, area) {
      const rgb = hex.match(/[a-f\d]{2}/gi).map(value => parseInt(value, 16));
      const left = Math.max(0, Math.floor(area.left));
      const top = Math.max(0, Math.floor(area.top));
      const right = Math.min(image.width, Math.ceil(area.right));
      const bottom = Math.min(image.height, Math.ceil(area.bottom));
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = (y * image.width + x) * 4;
          if (rgb.every((value, channel) => value === image.data[i + channel])) return [x, y];
        }
      }
      return null;
    }

    const hooks = {
      ready: nextFrame(),
      positions: stops.map(stop => stop.id),
      async goTo(id) {
        const stop = stops.find(stop => stop.id === id);
        if (!stop) throw new Error(`Unknown prototype stop ${id}`);
        navigation.go([stop]);
        while (camera.moving) await nextFrame();
        await nextFrame();
      },
      readState: () => ({
        position: position(), camera: { x: camera.x, y: camera.y, scale: camera.s },
        moving: camera.moving, reduced: camera.reducedMotion
      }),
      takeFrameWork() {
        const recorded = demo.samples();
        demo.measure();
        return (recorded ?? []).map(frame => frame.callback);
      },
      async contrastSamples() {
        if (position() !== 'machine' || innerWidth !== 1440) return [];
        const params = new URLSearchParams(location.hash.slice(1));
        for (const [key, value] of Object.entries(camera.view)) params.set(key, value);
        params.set('t', '16');
        history.replaceState(history.state, '', `#${params}`);
        demo.address.restore();
        dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        await nextFrame();
        const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        const styles = getComputedStyle(document.documentElement);
        const box = { left: 100, top: 70, right: canvas.width - 100, bottom: canvas.height - 70 };
        const pixel = (name, area = box) => findColor(image, styles.getPropertyValue(name).trim(), area);
        const { x: screenX, y: screenY } = camera.worldToScreen(555, 52);
        const { x: endX, y: endY } = camera.worldToScreen(939, 244);
        const screen = { left: screenX + 2, top: screenY + 2, right: endX - 2, bottom: endY - 2 };
        const nearbyGround = point => {
          if (!point) return null;
          const [x, y] = point;
          return pixel('--ground', { left: x - 16, top: y - 16, right: x + 16, bottom: y + 16 });
        };
        const label = pixel('--text2');
        const followed = pixel('--accent');
        const pair = (label, foreground, background, min) => ({
          label, foreground, background, min
        });
        return [
          pair('Canvas label on ground', label, nearbyGround(label), 4.5),
          pair('Screen high signal against inactive screen', pixel('--light', screen), pixel('--ink1', screen), 3),
          pair('Followed keyboard signal against ground', followed, nearbyGround(followed), 3)
        ];
      }
    };
    globalThis.pressAnyKeyVerify = hooks;
    globalThis.__pakUsedCameraAdapter = true;
  }, { once: true });
}
