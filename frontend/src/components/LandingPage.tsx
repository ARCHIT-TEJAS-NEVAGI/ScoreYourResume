import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  FileSearch,
  FileText,
  Layers,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import type { TemplateKey } from '../types';

interface LandingPageProps {
  onEnterAuth: (mode: 'login' | 'register') => void;
}

const SAMPLE_COMPANIES: Array<{
  key: string;
  company: string;
  role: string;
  beforeScore: number;
  afterScore: number;
  domainNote: string;
  beforeBullet: string;
  afterBullet: string;
  keywords: string[];
}> = [
  {
    key: 'stripe',
    company: 'Stripe',
    role: 'Backend Engineer',
    beforeScore: 58,
    afterScore: 91,
    domainNote: 'Financial infrastructure & APIs',
    beforeBullet: 'Worked on backend services for transactions and improved reliability.',
    afterBullet:
      'Engineered idempotent payment APIs in Node.js and PostgreSQL, raising checkout success consistency across high-traffic retries.',
    keywords: ['Idempotency', 'REST API', 'PostgreSQL', 'Distributed Systems', 'Observability'],
  },
  {
    key: 'microsoft',
    company: 'Microsoft',
    role: 'Full Stack Engineer',
    beforeScore: 61,
    afterScore: 89,
    domainNote: 'Cloud platforms & developer tools',
    beforeBullet: 'Built dashboards and APIs for internal teams using React and Python.',
    afterBullet:
      'Shipped TypeScript React dashboards backed by FastAPI microservices with automated CI/CD checks and role-based access.',
    keywords: ['TypeScript', 'React', 'FastAPI', 'CI/CD', 'RBAC'],
  },
  {
    key: 'razorpay',
    company: 'Razorpay',
    role: 'Software Engineer',
    beforeScore: 55,
    afterScore: 90,
    domainNote: 'Merchant payments & banking tech',
    beforeBullet: 'Fixed bugs in settlement jobs and wrote SQL queries for reports.',
    afterBullet:
      'Optimized batch reconciliation queries and webhook retry workers, cutting settlement reporting delays while preserving audit trails.',
    keywords: ['Webhooks', 'Reconciliation', 'SQL Optimization', 'Auditability', 'Latency'],
  },
];

const TEMPLATES_SHOWCASE: Array<{
  key: TemplateKey;
  name: string;
  tag: string;
  description: string;
  headerAlign: 'center' | 'left';
  accent: string;
  mono: boolean;
}> = [
  {
    key: 'classic',
    name: 'Classic',
    tag: 'Serif · Centered',
    description: 'Timeless centered masthead with crisp horizontal rules built for finance, consulting, and core engineering.',
    headerAlign: 'center',
    accent: '#161614',
    mono: false,
  },
  {
    key: 'modern',
    name: 'Modern',
    tag: 'Sans · Accent Bar',
    description: 'Left-aligned editorial header with a quiet terracotta spine and balanced breathing room.',
    headerAlign: 'left',
    accent: '#C24124',
    mono: false,
  },
  {
    key: 'executive',
    name: 'Executive',
    tag: 'Small-Caps · Spacious',
    description: 'Generous vertical rhythm and authoritative hierarchy tailored for senior and leadership applications.',
    headerAlign: 'center',
    accent: '#1F5143',
    mono: false,
  },
  {
    key: 'minimal',
    name: 'Minimal',
    tag: 'Hairline · Clean',
    description: 'Zero visual clutter—pure typography and strict left edges for fast recruiter scanning.',
    headerAlign: 'left',
    accent: '#666157',
    mono: false,
  },
  {
    key: 'technical',
    name: 'Technical',
    tag: 'Mono · Skills First',
    description: 'Surfaces languages, frameworks, and architecture projects immediately with crisp monospace accents.',
    headerAlign: 'left',
    accent: '#161614',
    mono: true,
  },
];

const WORKFLOW_STEPS = [
  {
    num: '01',
    icon: FileSearch,
    title: 'Parse every line verbatim',
    body: 'Upload PDF, DOCX, DOC, TXT, or scanned images. Built-in OCR and structured extraction keep every date, bullet, and metric intact.',
  },
  {
    num: '02',
    icon: Building2,
    title: 'Lookup company & role context',
    body: 'Enter any company name alongside the job description and role. The pipeline gathers company domain context to prioritize what actually matters there.',
  },
  {
    num: '03',
    icon: ShieldCheck,
    title: 'Score & verify truthfully',
    body: 'A deterministic 5-factor rubric measures keyword coverage, formatting, completeness, length, and action verbs while blocking invented claims.',
  },
  {
    num: '04',
    icon: FileText,
    title: 'Typeset to print-ready A4 PDF',
    body: 'Edit inline, tighten spacing to one ideal page, generate a matching cover letter, and export via headless Chromium across 5 layouts.',
  },
];

export function LandingPage({ onEnterAuth }: LandingPageProps) {
  const [activeSampleIdx, setActiveSampleIdx] = useState(0);
  const [showAfter, setShowAfter] = useState(true);
  const [activeTemplate, setActiveTemplate] = useState<TemplateKey>('modern');

  const sample = SAMPLE_COMPANIES[activeSampleIdx]!;
  const chosenTemplate =
    TEMPLATES_SHOWCASE.find((t) => t.key === activeTemplate) || TEMPLATES_SHOWCASE[0]!;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Editorial Navigation */}
      <header className="sticky top-0 z-30 border-b border-rule/90 bg-paper/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <a href="#top" className="flex items-center gap-3 group">
            <BrandMark size="md" />
            <div className="leading-tight">
              <div className="font-bold text-ink text-sm sm:text-[15px] tracking-tight">
                Score Your Resume
              </div>
              <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-ink-muted">
                Editorial ATS Studio
              </div>
            </div>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-ink-soft">
            <a href="#workflow" className="hover:text-terracotta transition-colors">
              How it works
            </a>
            <a href="#templates" className="hover:text-terracotta transition-colors">
              Templates
            </a>
            <a href="#standards" className="hover:text-terracotta transition-colors">
              Scoring rubric
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onEnterAuth('login')}
              className="px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold text-ink hover:bg-linen/80 transition-colors"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onEnterAuth('register')}
              className="btn-ink inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold"
            >
              Open Studio
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero */}
        <section className="relative border-b border-rule overflow-hidden">
          <div className="absolute inset-0 bg-drafting-grid opacity-55 pointer-events-none" />
          <div className="relative max-w-6xl mx-auto px-5 sm:px-8 pt-14 pb-20 md:pt-20 md:pb-24">
            <div className="grid lg:grid-cols-12 gap-12 lg:gap-10 items-center">
              {/* Left Copy */}
              <div className="lg:col-span-7 space-y-6 animate-fade-up">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-cream border border-rule text-[11px] font-mono uppercase tracking-[0.12em] text-ink-soft shadow-sm">
                  <span className="w-2 h-2 rounded-full bg-terracotta" />
                  Engineering Major Project · Archit Nevagi
                </div>

                <h1 className="font-serif text-5xl sm:text-6xl lg:text-[68px] leading-[0.98] tracking-[-0.02em] text-ink">
                  Resumes edited with the{' '}
                  <span className="italic text-terracotta">precision</span> of a
                  hiring desk.
                </h1>

                <p className="text-base sm:text-lg text-ink-soft max-w-xl leading-relaxed">
                  Drop your resume, paste a job description, and name the company.
                  Score Your Resume researches the company domain, scores your fit
                  across five transparent checks, and typesets a verified A4 PDF —
                  never inventing facts you did not earn.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onEnterAuth('register')}
                    className="btn-accent inline-flex items-center gap-2 px-6 py-3.5 rounded-xl text-sm font-semibold"
                  >
                    Tailor Your Resume
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <a
                    href="#workflow"
                    className="inline-flex items-center gap-1.5 px-5 py-3.5 rounded-xl bg-cream border border-rule hover:border-ink-soft text-sm font-semibold text-ink transition-colors shadow-paper"
                  >
                    Explore the pipeline
                    <ArrowUpRight className="w-4 h-4 text-ink-muted" />
                  </a>
                </div>

                <div className="pt-4 border-t border-rule/80 flex flex-wrap gap-x-6 gap-y-2 text-xs font-mono text-ink-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-forest" />
                    Auto-Find live JDs
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-forest" />
                    Company-aware tailoring
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-forest" />
                    5-factor ATS rubric
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-forest" />
                    Print-ready A4 PDF
                  </span>
                </div>
              </div>

              {/* Right Interactive Paper Proof */}
              <div className="lg:col-span-5 animate-fade-up-delay-1">
                <div className="relative">
                  {/* Offset backing card for tactile stacked-paper look */}
                  <div className="hidden sm:block absolute -inset-2 translate-x-2 translate-y-2 rounded-2xl bg-linen border border-rule -rotate-2" />

                  <div className="relative paper-card rounded-2xl p-6 space-y-5 shadow-sheet">
                    {/* Header bar */}
                    <div className="flex items-start justify-between gap-3 border-b border-rule pb-4">
                      <div>
                        <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-ink-muted">
                          Interactive Red-Pen Desk
                        </p>
                        <h2 className="font-serif text-2xl text-ink mt-0.5 leading-tight">
                          {sample.role}{' '}
                          <span className="italic text-ink-muted">at</span>{' '}
                          {sample.company}
                        </h2>
                        <p className="text-xs text-ink-muted mt-0.5 flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-terracotta" />
                          {sample.domainNote}
                        </p>
                      </div>

                      <div
                        className={`px-3 py-2 rounded-xl border text-center min-w-[74px] transition-colors ${
                          showAfter
                            ? 'bg-forest-soft border-forest-border text-forest'
                            : 'bg-terracotta-soft border-terracotta-border text-terracotta'
                        }`}
                      >
                        <div className="font-mono text-2xl font-bold leading-none">
                          {showAfter ? sample.afterScore : sample.beforeScore}
                        </div>
                        <div className="text-[10px] font-mono uppercase tracking-wider mt-1">
                          {showAfter ? 'Tailored' : 'Raw'}
                        </div>
                      </div>
                    </div>

                    {/* Company switcher */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {SAMPLE_COMPANIES.map((item, idx) => (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => setActiveSampleIdx(idx)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition ${
                              idx === activeSampleIdx
                                ? 'bg-ink text-cream border-ink'
                                : 'bg-paper text-ink-soft border-rule hover:border-ink-muted'
                            }`}
                          >
                            {item.company}
                          </button>
                        ))}
                      </div>

                      <div className="inline-flex rounded-md border border-rule bg-paper p-0.5 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setShowAfter(false)}
                          className={`px-2 py-0.5 rounded transition ${
                            !showAfter ? 'bg-cream text-ink shadow-sm' : 'text-ink-muted'
                          }`}
                        >
                          Before
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAfter(true)}
                          className={`px-2 py-0.5 rounded transition ${
                            showAfter ? 'bg-cream text-forest shadow-sm' : 'text-ink-muted'
                          }`}
                        >
                          After
                        </button>
                      </div>
                    </div>

                    {/* Bullet preview */}
                    <div
                      className={`rounded-xl border p-4 space-y-2 transition-colors ${
                        showAfter
                          ? 'bg-forest-soft/60 border-forest-border'
                          : 'bg-paper border-rule'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.12em]">
                        <span className={showAfter ? 'text-forest' : 'text-terracotta'}>
                          {showAfter
                            ? 'Tailored bullet · verified against source'
                            : 'Original bullet · vague phrasing'}
                        </span>
                        {showAfter && (
                          <span className="text-forest font-bold">
                            +{sample.afterScore - sample.beforeScore} pts
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] leading-relaxed text-ink">
                        “{showAfter ? sample.afterBullet : sample.beforeBullet}”
                      </p>
                    </div>

                    {/* Extracted keywords */}
                    <div className="space-y-2">
                      <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-ink-muted">
                        Role &amp; company signals aligned
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {sample.keywords.map((kw) => (
                          <span
                            key={kw}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                              showAfter
                                ? 'bg-cream border-forest-border text-forest'
                                : 'bg-paper border-rule text-ink-muted line-through decoration-terracotta/60'
                            }`}
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Workflow Band */}
        <section id="workflow" className="max-w-6xl mx-auto px-5 sm:px-8 py-20">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div className="space-y-2">
              <p className="text-xs font-mono uppercase tracking-[0.16em] text-terracotta">
                Four-Stage Architecture
              </p>
              <h2 className="font-serif text-4xl sm:text-5xl text-ink leading-tight">
                From messy PDF to{' '}
                <span className="italic">company-specific</span> edition.
              </h2>
            </div>
            <p className="text-sm text-ink-muted max-w-sm leading-relaxed">
              Every run combines deterministic text parsing, live company domain
              lookup, factual verification, and headless Chromium typesetting.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {WORKFLOW_STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <article
                  key={step.num}
                  className="paper-card paper-card-hover rounded-2xl p-6 flex flex-col justify-between gap-5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-terracotta">
                      /{step.num}
                    </span>
                    <div className="w-9 h-9 rounded-lg bg-paper border border-rule flex items-center justify-center text-ink">
                      <Icon className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h3 className="font-bold text-ink text-base">{step.title}</h3>
                    <p className="text-sm text-ink-muted leading-relaxed">{step.body}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Auto-Find JD Feature Spotlight */}
        <section className="max-w-6xl mx-auto px-5 sm:px-8 pb-20">
          <div className="paper-card rounded-2xl p-7 sm:p-10 border border-rule shadow-sheet relative overflow-hidden">
            <div className="absolute -right-24 -top-24 w-72 h-72 rounded-full bg-forest-soft/70 blur-3xl pointer-events-none" />
            <div className="relative grid lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-7 space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-forest-soft border border-forest-border text-[11px] font-mono uppercase tracking-[0.12em] text-forest">
                  <Sparkles className="w-3.5 h-3.5" />
                  Unlocked With Your Free Account
                </div>

                <h2 className="font-serif text-4xl sm:text-5xl text-ink leading-[1.03]">
                  Skip the copy-paste.{' '}
                  <span className="italic text-forest">Auto-Find</span> the live job
                  description.
                </h2>

                <p className="text-sm sm:text-base text-ink-soft leading-relaxed max-w-xl">
                  Just type a <strong>Company Name</strong> and <strong>Job Role</strong>.
                  Our smart search locates the real posting across career portals, strips
                  duplicate boilerplate and dead listings, and drops the clean JD straight
                  into your editor — ready to review before tailoring.
                </p>

                <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5 text-xs sm:text-sm text-ink-soft pt-1">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-forest shrink-0 mt-0.5" />
                    <span>Filter by <strong>Location</strong>, <strong>Work Mode</strong> &amp; <strong>Experience</strong></span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-forest shrink-0 mt-0.5" />
                    <span>Narrow by <strong>Job Type</strong> &amp; <strong>Posted Within</strong></span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-forest shrink-0 mt-0.5" />
                    <span><strong>Exact Employer Match</strong> prevents wrong-company results</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-forest shrink-0 mt-0.5" />
                    <span>Automatic fallback to <strong>Paste, Upload, or Link</strong></span>
                  </li>
                </ul>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onEnterAuth('register')}
                    className="btn-accent inline-flex items-center gap-2 px-6 py-3.5 rounded-xl text-sm font-semibold"
                  >
                    Get Started — Create Free Account
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-mono text-ink-muted">
                    Takes 20 seconds · Keep full history privately
                  </span>
                </div>
              </div>

              {/* Compact Visual Mock Card */}
              <div className="lg:col-span-5">
                <div className="rounded-xl border border-rule bg-paper/90 p-5 space-y-4 shadow-paper">
                  <div className="flex items-center justify-between border-b border-rule pb-3">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-forest font-semibold">
                      <Search className="w-3.5 h-3.5" />
                      Auto-Find Preview
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-forest-soft border border-forest-border text-[10px] font-mono text-forest">
                      Exact Match
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-rule bg-cream px-3 py-2">
                      <div className="text-[10px] font-mono uppercase text-ink-muted">Company</div>
                      <div className="font-semibold text-ink mt-0.5 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-terracotta" />
                        Microsoft
                      </div>
                    </div>
                    <div className="rounded-lg border border-rule bg-cream px-3 py-2">
                      <div className="text-[10px] font-mono uppercase text-ink-muted">Role</div>
                      <div className="font-semibold text-ink mt-0.5 truncate">AI Engineer</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px] font-mono text-ink-soft">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-cream border border-rule">
                      <MapPin className="w-3 h-3 text-terracotta" />
                      Bengaluru
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-cream border border-rule">
                      Hybrid
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-cream border border-rule">
                      Entry · 0–2 yrs
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-cream border border-rule">
                      Past month
                    </span>
                  </div>

                  <div className="rounded-lg border border-forest-border bg-forest-soft/70 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.1em] text-forest">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Check className="w-3 h-3" />
                        Clean JD Imported
                      </span>
                      <span>Verified Employer</span>
                    </div>
                    <p className="text-xs text-ink leading-relaxed">
                      Responsibilities, Minimum &amp; Preferred Qualifications, and core
                      skills extracted cleanly — ready to tailor your resume in one click.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Template Press Showcase */}
        <section
          id="templates"
          className="border-y border-rule bg-cream/70 relative overflow-hidden"
        >
          <div className="absolute inset-0 bg-dot-paper opacity-45 pointer-events-none" />
          <div className="relative max-w-6xl mx-auto px-5 sm:px-8 py-20">
            <div className="grid lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-2">
                  <p className="text-xs font-mono uppercase tracking-[0.16em] text-forest">
                    <Layers className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                    Typesetting Desk
                  </p>
                  <h2 className="font-serif text-4xl sm:text-5xl text-ink leading-tight">
                    Five recruiter-tested{' '}
                    <span className="italic">A4 layouts.</span>
                  </h2>
                  <p className="text-sm text-ink-muted leading-relaxed">
                    Every template is single-column, cleanly selectable, and
                    checked against ATS parser rules with adjustable page density
                    (compact, standard, comfortable).
                  </p>
                </div>

                <div className="space-y-2">
                  {TEMPLATES_SHOWCASE.map((t) => {
                    const active = t.key === activeTemplate;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => setActiveTemplate(t.key)}
                        className={`w-full text-left px-4 py-3 rounded-xl border flex items-center justify-between gap-3 transition ${
                          active
                            ? 'bg-ink text-cream border-ink shadow-paper'
                            : 'bg-cream border-rule text-ink hover:border-ink-muted'
                        }`}
                      >
                        <div>
                          <span className="font-bold text-sm">{t.name}</span>
                          <span
                            className={`ml-2 text-[11px] font-mono ${
                              active ? 'text-cream/70' : 'text-ink-muted'
                            }`}
                          >
                            {t.tag}
                          </span>
                        </div>
                        <ArrowRight
                          className={`w-4 h-4 transition-transform ${
                            active ? 'translate-x-0 text-terracotta-border' : 'text-ink-faint'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Miniature A4 Specimen */}
              <div className="lg:col-span-7">
                <div className="max-w-md mx-auto paper-card rounded-2xl p-5 sm:p-6 shadow-sheet">
                  <div className="flex items-center justify-between mb-4 pb-3 border-b border-rule">
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                      Specimen · {chosenTemplate.name}
                    </span>
                    <span className="text-[11px] font-mono text-forest bg-forest-soft border border-forest-border px-2 py-0.5 rounded-full">
                      A4 · 1 Page
                    </span>
                  </div>

                  {/* Sheet wireframe */}
                  <div className="aspect-[1/1.28] rounded-lg border border-rule bg-white p-6 shadow-inner flex flex-col gap-4 relative overflow-hidden">
                    {chosenTemplate.key === 'modern' && (
                      <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-terracotta" />
                    )}
                    <div
                      className={`border-b pb-3 ${
                        chosenTemplate.headerAlign === 'center' ? 'text-center' : 'text-left'
                      }`}
                      style={{ borderColor: chosenTemplate.accent }}
                    >
                      <div
                        className={`text-lg font-bold tracking-tight ${
                          chosenTemplate.mono
                            ? 'font-mono uppercase'
                            : chosenTemplate.key === 'classic' || chosenTemplate.key === 'executive'
                              ? 'font-serif text-2xl'
                              : 'font-sans'
                        }`}
                        style={{ color: chosenTemplate.accent }}
                      >
                        Ananya Sharma
                      </div>
                      <div className="text-[10px] font-mono text-ink-muted mt-1">
                        Bengaluru · ananya@example.com · github.com/ananya
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div
                        className={`text-[9px] font-bold uppercase tracking-[0.14em] ${
                          chosenTemplate.mono ? 'font-mono' : ''
                        }`}
                        style={{ color: chosenTemplate.accent }}
                      >
                        {chosenTemplate.key === 'technical' ? 'Technical Stack' : 'Summary'}
                      </div>
                      <div className="h-2 w-full rounded bg-ink/10" />
                      <div className="h-2 w-11/12 rounded bg-ink/10" />
                      <div className="h-2 w-3/4 rounded bg-ink/10" />
                    </div>

                    <div className="space-y-2">
                      <div
                        className={`text-[9px] font-bold uppercase tracking-[0.14em] ${
                          chosenTemplate.mono ? 'font-mono' : ''
                        }`}
                        style={{ color: chosenTemplate.accent }}
                      >
                        Experience
                      </div>
                      {[1, 2].map((row) => (
                        <div key={row} className="space-y-1.5 pt-1">
                          <div className="flex justify-between items-center">
                            <div className="h-2.5 w-2/5 rounded bg-ink/70" />
                            <div className="h-2 w-1/5 rounded bg-ink/20" />
                          </div>
                          <div className="h-2 w-full rounded bg-ink/10" />
                          <div className="h-2 w-10/12 rounded bg-ink/10" />
                          <div className="h-2 w-4/5 rounded bg-ink/10" />
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1.5 mt-auto pt-2 border-t border-rule/60">
                      <div
                        className={`text-[9px] font-bold uppercase tracking-[0.14em] ${
                          chosenTemplate.mono ? 'font-mono' : ''
                        }`}
                        style={{ color: chosenTemplate.accent }}
                      >
                        Education
                      </div>
                      <div className="h-2 w-3/5 rounded bg-ink/25" />
                      <div className="h-2 w-2/5 rounded bg-ink/10" />
                    </div>
                  </div>

                  <p className="text-xs text-ink-muted mt-4 leading-relaxed">
                    {chosenTemplate.description}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Scoring Rubric / Manifesto */}
        <section id="standards" className="max-w-6xl mx-auto px-5 sm:px-8 py-20">
          <div className="grid md:grid-cols-3 gap-8">
            <div className="space-y-3 border-t-2 border-ink pt-5">
              <div className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-[0.12em] text-terracotta">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Deterministic Scoring
              </div>
              <h3 className="font-serif text-3xl text-ink leading-tight">
                No mystery numbers.
              </h3>
              <p className="text-sm text-ink-muted leading-relaxed">
                Every score breaks cleanly into Keyword Alignment (40%), Formatting
                Safety (20%), Completeness (20%), Ideal Length (10%), and Strong
                Action Verbs (10%).
              </p>
            </div>

            <div className="space-y-3 border-t-2 border-forest pt-5">
              <div className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-[0.12em] text-forest">
                <ShieldCheck className="w-3.5 h-3.5" />
                Truthfulness Guard
              </div>
              <h3 className="font-serif text-3xl text-ink leading-tight">
                Zero fabricated history.
              </h3>
              <p className="text-sm text-ink-muted leading-relaxed">
                Your uploaded resume remains the single source of truth. Every
                rewritten bullet is audited against the original text before a PDF
                is saved or downloaded.
              </p>
            </div>

            <div className="space-y-3 border-t-2 border-terracotta pt-5">
              <div className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-[0.12em] text-terracotta">
                <Building2 className="w-3.5 h-3.5" />
                Company Briefs
              </div>
              <h3 className="font-serif text-3xl text-ink leading-tight">
                Written for the actual firm.
              </h3>
              <p className="text-sm text-ink-muted leading-relaxed">
                Provide a company name, role, and job description. We pull public
                company domain context so your summary and cover letter read like
                you did your homework.
              </p>
            </div>
          </div>

          {/* Closing CTA Card */}
          <div className="mt-16 rounded-2xl bg-ink text-cream p-8 sm:p-12 flex flex-col md:flex-row md:items-center justify-between gap-6 border border-ink relative overflow-hidden">
            <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-gradient-to-l from-terracotta/20 to-transparent pointer-events-none" />
            <div className="space-y-2 relative">
              <p className="text-xs font-mono uppercase tracking-[0.14em] text-terracotta-border">
                Ready for your next application
              </p>
              <h2 className="font-serif text-4xl sm:text-5xl leading-tight">
                Walk into screening with a{' '}
                <span className="italic text-paper">sharper</span> sheet.
              </h2>
            </div>
            <div className="flex flex-wrap gap-3 relative shrink-0">
              <button
                type="button"
                onClick={() => onEnterAuth('register')}
                className="btn-accent inline-flex items-center gap-2 px-6 py-3.5 rounded-xl text-sm font-semibold"
              >
                Create Free Account
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onEnterAuth('login')}
                className="px-5 py-3.5 rounded-xl border border-cream/25 hover:bg-cream/10 text-sm font-semibold text-cream transition-colors"
              >
                Sign In
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Editorial Footer */}
      <footer className="border-t border-rule bg-cream/60">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-ink-muted">
          <div className="flex items-center gap-2.5">
            <BrandMark size="sm" />
            <span>
              <strong className="text-ink font-semibold">Score Your Resume</strong>{' '}
              — Engineering Major Project by{' '}
              <strong className="text-ink font-semibold">Archit Nevagi</strong>
            </span>
          </div>
          <div className="font-mono text-[11px] uppercase tracking-[0.12em]">
            React · Node.js · FastAPI · MongoDB · Playwright
          </div>
        </div>
      </footer>
    </div>
  );
}
