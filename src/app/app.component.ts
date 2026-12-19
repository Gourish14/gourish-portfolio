import { ChangeDetectionStrategy, Component, ElementRef, NgZone, OnDestroy, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { ZoneMapComponent } from './zone-map.component';
import type { Yard } from './yard';

interface Stack { title: string; paint: string; items: string[]; }
interface Job { title: string; text: string; }
interface Certificate { name: string; issuer: string; url: string; }

@Component({
  selector: 'app-root',
  imports: [ZoneMapComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly hero = viewChild.required<ElementRef<HTMLElement>>('hero');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('yard');
  private readonly doors = viewChild.required<ElementRef<HTMLElement>>('doors');
  private yard?: Yard;
  private readonly observers: IntersectionObserver[] = [];

  readonly night = signal(document.documentElement.classList.contains('night'));
  readonly pastHero = signal(false);
  readonly yardReady = signal(false);
  readonly messy = signal(false);
  readonly doorsOpen = signal(false);
  readonly copied = signal(false);

  readonly email = 'gourishbhagat01@gmail.com';

  /** Listed bottom of the stack first: what the rest stands on. */
  readonly stacks: Stack[] = [
    { title: 'Backend', paint: 'red', items: ['Java', 'Spring Boot', 'Spring MVC', 'Spring REST', 'Spring Security', 'Hibernate', 'JPA', 'Microservices'] },
    { title: 'Frontend', paint: 'blue', items: ['JavaScript', 'TypeScript', 'Angular 14+', 'HTML5', 'SCSS and CSS3', 'PrimeNG', 'Mapbox GL JS'] },
    { title: 'Cloud and delivery', paint: 'green', items: ['AWS', 'EC2', 'ECS', 'ECR', 'S3', 'RDS', 'Lambda', 'CloudWatch', 'SNS', 'SQS', 'CodePipeline', 'Git', 'Maven'] },
    { title: 'Data and testing', paint: 'pink', items: ['MySQL', 'MS SQL Server', 'Native SQL', 'JPA Specifications', 'JUnit', 'Postman', 'Performance tuning'] },
    { title: 'AI', paint: 'navy', items: ['Generative AI', 'LLM integration', 'AI-assisted development', 'GitHub Copilot', 'Claude Code'] },
  ];

  readonly work: Job[] = [
    { title: 'Shipment data services', text: 'REST microservices in Java and Spring Boot, secured with JWT. They filter and query high volumes of shipment data using JPA Specifications and native SQL.' },
    { title: 'Map dashboards', text: 'Angular and TypeScript dashboards on Mapbox GL JS and PrimeNG, with custom markers and geofences drawn as polygons and circles.' },
    { title: 'AWS and releases', text: 'Cognito, Secrets Manager, EC2 and CloudWatch, with automated builds and deployments through CodePipeline.' },
    { title: 'Teamwork', text: 'One of ten people on an Agile team, taking part in development, code review, testing, debugging and production releases.' },
  ];

  readonly certificates: Certificate[] = [
    { name: 'AI Fluency Framework & Foundations', issuer: 'Anthropic', url: 'https://verify.skilljar.com/c/pnqp46zhptg3' },
    { name: 'Claude 101', issuer: 'Anthropic', url: 'https://verify.skilljar.com/c/2x7c3jznswfm' },
    { name: 'Generative AI Fundamentals', issuer: 'Databricks', url: 'https://credentials.databricks.com/a5029c4a-54c6-42d2-a92c-11d330558832' },
    { name: 'Angular, The Complete Guide', issuer: 'Udemy', url: 'https://www.udemy.com/certificate/UC-edf9b7eb-0019-4b87-a400-c8342a8f4509/' },
    { name: 'Java Programming Master Class', issuer: 'Udemy', url: 'https://www.udemy.com/certificate/UC-1b70ee1f-f51c-43c2-9c21-35b96156cdd3/' },
    { name: 'SQL Advanced', issuer: 'HackerRank', url: 'https://www.hackerrank.com/certificates/65863bdec608' },
    { name: 'SQL Intermediate', issuer: 'HackerRank', url: 'https://www.hackerrank.com/certificates/b6b0392fd1dd' },
    { name: 'SQL Basic', issuer: 'HackerRank', url: 'https://www.hackerrank.com/certificates/c97a4824760e' },
  ];

  constructor() {
    afterNextRender(() => {
      const nav = new IntersectionObserver(([e]) => this.pastHero.set(!e.isIntersecting), { rootMargin: '-72px 0px 0px' });
      nav.observe(this.hero().nativeElement);
      const doors = new IntersectionObserver(([e]) => { if (e.isIntersecting) { this.doorsOpen.set(true); doors.disconnect(); } }, { threshold: 0.55 });
      doors.observe(this.doors().nativeElement);
      this.observers.push(nav, doors);
      void this.openYard();
    });
  }

  private async openYard(): Promise<void> {
    try {
      const { Yard } = await import('./yard');
      this.yard = this.zone.runOutsideAngular(() => new Yard({
        canvas: this.canvas().nativeElement,
        host: this.hero().nativeElement,
        night: this.night(),
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        onMessyChange: (messy) => this.zone.run(() => this.messy.set(messy)),
      }));
      this.yardReady.set(true);
    } catch (error) {
      console.warn('3D yard unavailable', error); // the page reads fine without it
    }
  }

  drop(): void { this.yard?.dropAnywhere(); }
  restack(): void { this.yard?.restack(); }

  toggleNight(): void {
    const night = !this.night();
    this.night.set(night);
    document.documentElement.classList.toggle('night', night);
    this.yard?.setNight(night);
    try { localStorage.setItem('yard-light', night ? 'night' : 'day'); } catch { /* private browsing */ }
  }

  go(id: string, event: Event): void {
    event.preventDefault();
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
  }

  async copyEmail(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.email);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2200);
    } catch { location.href = `mailto:${this.email}`; }
  }

  ngOnDestroy(): void {
    this.yard?.dispose();
    this.observers.forEach((o) => o.disconnect());
  }
}
