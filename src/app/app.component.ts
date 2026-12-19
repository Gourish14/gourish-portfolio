import { ChangeDetectionStrategy, Component, ElementRef, NgZone, OnDestroy, afterNextRender, inject, signal, viewChild } from '@angular/core';
import type { Yard } from './yard';

interface SkillGroup { title: string; items: string[]; }
interface Experience { role: string; company: string; period: string; bullets: string[]; }
interface Certification { name: string; url: string; }

@Component({
  selector: 'app-root',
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

  readonly email = 'gourishbhagat01@gmail.com';

  readonly paints = ['red', 'blue', 'green', 'pink', 'navy'];

  readonly skills: SkillGroup[] = [
    { title: 'Backend', items: ['Java','Spring Boot','Spring MVC','Spring REST','Spring Security','Hibernate','JPA','Microservices'] },
    { title: 'Frontend', items: ['Angular 14+','TypeScript','JavaScript','HTML5','SCSS/CSS3','PrimeNG','Mapbox GL JS'] },
    { title: 'Cloud & DevOps', items: ['AWS','EC2','ECS','ECR','S3','RDS','Lambda','CloudWatch','SNS','SQS','CodePipeline','Git','Maven'] },
    { title: 'Data & Quality', items: ['MySQL','MS SQL Server','JPA Specifications','Native SQL','JUnit','Postman','Performance Optimization'] },
    { title: 'AI & Modern Development', items: ['Generative AI','LLM Integration','AI-Assisted Development','GitHub Copilot','Claude Code'] }
  ];

  readonly experience: Experience[] = [{
    role: 'Full Stack Software Developer', company: 'Cozentus Technologies Private Limited', period: 'Jul 2023 — Present',
    bullets: [
      'Developed RESTful microservices using Java and Spring Boot with JWT authentication, JPA Specifications and native SQL for high-volume shipment data.',
      'Built Angular/TypeScript geospatial dashboards with Mapbox GL JS, custom markers, geo-fencing, polygons, circles and PrimeNG.',
      'Implemented AWS Cognito, Secrets Manager, EC2 and CloudWatch with automated CI/CD using AWS CodePipeline.',
      'Reduced deployment downtime by 50% and manual monitoring effort by 50% through delivery automation and risk-alerting capabilities.',
      'Collaborated in a 10-member Agile/Scrum team across development, code reviews, testing, debugging and production releases.'
    ]
  }];

  readonly education = { degree: 'B.Tech in Electronics & Communication Engineering', institute: 'Silicon Institute of Technology, Sambalpur, Odisha', period: '2019 — 2023', score: 'CGPA 9.13' };

  readonly certifications: Certification[] = [
    { name: 'Java Programming Master Class for Software Developers — Udemy', url: 'https://www.udemy.com/certificate/UC-1b70ee1f-f51c-43c2-9c21-35b96156cdd3/' },
    { name: 'Angular – The Complete Guide — Udemy', url: 'https://www.udemy.com/certificate/UC-edf9b7eb-0019-4b87-a400-c8342a8f4509/' },
    { name: 'Generative AI Fundamentals — Databricks', url: 'https://credentials.databricks.com/a5029c4a-54c6-42d2-a92c-11d330558832' },
    { name: 'Claude 101 — Anthropic', url: 'https://verify.skilljar.com/c/2x7c3jznswfm' },
    { name: 'AI Fluency Framework & Foundations — Anthropic', url: 'https://verify.skilljar.com/c/pnqp46zhptg3' }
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

  ngOnDestroy(): void {
    this.yard?.dispose();
    this.observers.forEach((o) => o.disconnect());
  }
}
