import { RotateCw } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type RefObject } from 'react';

/** Screens in CSS pixels, held upright. `cutout` is what the hardware and system draw over the game. */
const DEVICES = [
  { name: 'iPhone SE', width: 375, height: 667, radius: 0, cutout: 'none' },
  { name: 'iPhone 16', width: 393, height: 852, radius: 55, cutout: 'island' },
  { name: 'iPhone 16 Pro Max', width: 440, height: 956, radius: 62, cutout: 'island' },
  { name: 'iPad mini', width: 744, height: 1133, radius: 22, cutout: 'bar' },
  { name: 'iPad Air 11″', width: 820, height: 1180, radius: 18, cutout: 'bar' },
  { name: 'iPad Pro 13″', width: 1032, height: 1376, radius: 18, cutout: 'bar' },
] as const;

/** Space kept around the device, for its bezel and the controls. */
const MARGIN = 44;

/** Gives the screen of a chosen device its size, shrunk when the panel is smaller. */
export function useDevice(panel: RefObject<HTMLElement | null>, playing: boolean) {
  const [name, setName] = useState('');
  const [landscape, setLandscape] = useState(false);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = panel.current!;
    const observer = new ResizeObserver(() => setRoom({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [panel]);

  const device = DEVICES.find((d) => d.name === name);
  // Games show their touch controls once they see a touch. Repeated, as another scene may listen anew
  const touch = playing && device !== undefined;
  useEffect(() => {
    if (!touch) return;
    const announce = () => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
    const timer = setInterval(announce, 500);
    return () => clearInterval(timer);
  }, [touch]);
  let style: CSSProperties | undefined;
  if (device) {
    const width = landscape ? device.height : device.width;
    const height = landscape ? device.width : device.height;
    const scale = Math.max(0.1, Math.min(1, (room.width - 2 * MARGIN) / width, (room.height - 2 * MARGIN) / height));
    style = { width, height, borderRadius: device.radius, transform: `translate(-50%, -50%) scale(${scale})` };
  }
  const screen = {
    className: device ? `viewport-screen device ${landscape ? 'landscape' : ''}` : 'viewport-screen',
    style,
  };
  const cutout = device && device.cutout !== 'none' && (
    <>
      {device.cutout === 'island' && <div className="device-island" />}
      <div className="device-home" />
    </>
  );
  const picker = (
    <div className="viewport-device">
      <select
        aria-label="Device preview"
        value={name}
        // The keys go back to the game
        onChange={(e) => { setName(e.target.value); e.target.blur(); }}
      >
        <option value="">Free size</option>
        {DEVICES.map((d) => <option key={d.name} value={d.name}>{d.name} · {d.width}×{d.height}</option>)}
      </select>
      {device && (
        <button
          type="button"
          className="icon-button"
          title="Rotate device"
          aria-label="Rotate device"
          aria-pressed={landscape}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setLandscape(!landscape)}
        >
          <RotateCw size={14} />
        </button>
      )}
    </div>
  );
  return { screen, cutout, picker };
}
