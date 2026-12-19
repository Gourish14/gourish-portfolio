import { ChangeDetectionStrategy, Component, ElementRef, computed, signal, viewChild } from '@angular/core';

interface Point { x: number; y: number; }
interface LogEntry { id: number; inside: boolean; time: string; }

/** A small geofence: drag the ship or the zone's corners and the log reports each crossing. */
@Component({
  selector: 'app-zone-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './zone-map.component.html',
  styleUrl: './zone-map.component.css',
})
export class ZoneMapComponent {
  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('map');
  private dragging: 'ship' | number | null = null;
  private nextId = 1;

  readonly ship = signal<Point>({ x: 205, y: 395 });
  readonly heading = signal(62);
  readonly trail = signal<Point[]>([]);
  readonly corners = signal<Point[]>([
    { x: 408, y: 168 }, { x: 560, y: 138 }, { x: 640, y: 262 }, { x: 560, y: 392 }, { x: 396, y: 330 },
  ]);
  readonly log = signal<LogEntry[]>([]);

  readonly zonePath = computed(() => this.corners().map((p) => `${p.x},${p.y}`).join(' '));
  readonly trailPath = computed(() => this.trail().map((p) => `${p.x},${p.y}`).join(' '));
  readonly inside = computed(() => contains(this.corners(), this.ship()));

  grab(target: 'ship' | number, event: PointerEvent): void {
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    (event.currentTarget as SVGElement).focus({ preventScroll: true });
    this.dragging = target;
  }

  move(event: PointerEvent): void {
    if (this.dragging === null) return;
    const matrix = this.svg().nativeElement.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    this.place(this.dragging, p);
  }

  release(): void { this.dragging = null; }

  nudge(target: 'ship' | number, event: KeyboardEvent): void {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, -14], ArrowDown: [0, 14],
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    const from = target === 'ship' ? this.ship() : this.corners()[target];
    this.place(target, { x: from.x + step[0], y: from.y + step[1] });
  }

  private place(target: 'ship' | number, to: Point): void {
    const was = this.inside();
    const p = { x: Math.min(770, Math.max(30, to.x)), y: Math.min(490, Math.max(30, to.y)) };
    if (target === 'ship') {
      const from = this.ship();
      const last = this.trail().at(-1) ?? from;
      if (Math.hypot(p.x - last.x, p.y - last.y) > 9) {
        this.heading.set((Math.atan2(p.y - last.y, p.x - last.x) * 180) / Math.PI + 90);
        this.trail.update((points) => [...points, p].slice(-60));
      }
      this.ship.set(p);
    } else {
      this.corners.update((points) => points.map((old, i) => (i === target ? p : old)));
    }
    const now = this.inside();
    if (now !== was) {
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      this.log.update((entries) => [{ id: this.nextId++, inside: now, time }, ...entries].slice(0, 5));
    }
  }
}

function contains(polygon: Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
