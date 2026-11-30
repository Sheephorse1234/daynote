import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { eventsOf, type Line, type Project } from './model';
const DAY = 86_400_000;
function todayUTC() { const now = new Date(); return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()); }
function dateLabel(stamp: number) { const date = new Date(stamp); return `${date.getUTCMonth() + 1}.${date.getUTCDate()}`; }
const colors = ['#527b68', '#587ca2', '#9a7845', '#8b6d91', '#477f86'];
function projectColor(id: string | null) {
  if (!id) return '#7d8688';
  let hash = 0; for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length];
}
export default function Timeline({ lines, projects: registeredProjects, onOpen }: { lines: Line[]; projects: Project[]; onOpen: () => void }) {
  const events = useMemo(() => eventsOf(lines, registeredProjects), [lines, registeredProjects]);
  const projects = useMemo(() => {
    const ids = new Set(events.map(event => event.projectId));
    return registeredProjects.filter(project => ids.has(project.id)).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [events, registeredProjects]);
  const names = useMemo(() => new Map(projects.map(project => [project.id, project.name])), [projects]);
  const label = (id: string | null) => (id && names.get(id)) || '전체 종합일정';
  const pending = useMemo(() => {
    const ids = new Set(events.map(event => event.id));
    return lines.filter(row => row.schedule && !ids.has(row.id)).length;
  }, [lines, events]);
  const [selected, select] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [windowDays, setWindowDays] = useState(30);
  const [toast, setToast] = useState<{ text: string; y: number; right: number } | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const scrubIndex = useRef<number | null>(null);
  const choices = [null, ...projects.map(project => project.id)];
  const actual = selected && names.has(selected) ? selected : null;
  const filtered = useMemo(() => events.filter(event => !actual || event.projectId === actual), [events, actual]);
  const today = todayUTC();
  const start = anchor ?? filtered[0]?.start.stamp ?? today;
  const end = start + (windowDays - 1) * DAY;
  const visible = filtered.filter(event => event.start.stamp <= end && event.end.stamp >= start);
  const step = windowDays === 14 ? 2 : windowDays === 30 ? 5 : 15;
  const ticks = Array.from({ length: Math.ceil(windowDays / step) }, (_, index) => index * step);
  // Day labels, grid and milestones share the centre of the same day cell.
  // Duration bars include each stated day, from its left to its right edge.
  const dayCenter = (stamp: number) => ((stamp - start) / DAY + 0.5) / windowDays * 100;
  function scrub(y: number) {
    const rect = rail.current!.getBoundingClientRect();
    const index = Math.max(0, Math.min(choices.length - 1, Math.floor((y - rect.top) / rect.height * choices.length)));
    if (scrubIndex.current !== index) { select(choices[index]); setAnchor(null); scrubIndex.current = index; }
    setToast({ text: label(choices[index]), y: Math.max(70, Math.min(window.innerHeight - 50, y - 32)), right: window.innerWidth - rect.left + 12 });
  }
  function endScrub() { scrubIndex.current = null; setToast(null); }
  return <section className="schedule" aria-label="일정 타임라인">
    <div className="section-heading"><h1>{label(actual)}</h1><span className="event-count">{filtered.length}개</span></div>
    <div className="timeline-controls">
      <div className="period-controls"><button aria-label="이전 기간" onClick={() => setAnchor(start - windowDays * DAY)}>←</button><button onClick={() => setAnchor(today)}>오늘</button><button aria-label="다음 기간" onClick={() => setAnchor(start + windowDays * DAY)}>→</button><button onClick={() => setAnchor(null)}>첫 일정</button></div>
      <select aria-label="표시 기간" value={windowDays} onChange={event => setWindowDays(+event.target.value)}><option value={14}>2주</option><option value={30}>한 달</option><option value={90}>3개월</option></select>
    </div>
    <p className="range-label">{new Date(start).getUTCFullYear()}년 {dateLabel(start)} — {new Date(end).getUTCFullYear() !== new Date(start).getUTCFullYear() ? `${new Date(end).getUTCFullYear()}년 ` : ''}{dateLabel(end)}</p>
    <div className="timeline-scroll" data-no-swipe="true" tabIndex={0} aria-label="일정표 가로 스크롤">
      <div className="timeline-table" style={{ minWidth: windowDays === 90 ? 1000 : 640 }}>
        <div className="timeline-head"><span className="event-column">일정</span><div className="axis">{ticks.map(offset => <span key={offset} className={`axis-tick ${start + offset * DAY === today ? 'is-today' : ''}`} data-offset={offset} style={{ left: `${dayCenter(start + offset * DAY)}%` }}>{dateLabel(start + offset * DAY)}</span>)}</div></div>
        {visible.map(event => {
          const left = (Math.max(event.start.stamp, start) - start) / (windowDays * DAY) * 100;
          const width = (Math.min(event.end.stamp + DAY, end + DAY) - Math.max(event.start.stamp, start)) / (windowDays * DAY) * 100;
          const milestone = event.start.stamp === event.end.stamp;
          return <div className={`timeline-row ${event.done ? 'finished' : ''}`} key={event.id} style={{ '--project-color': projectColor(event.projectId) } as CSSProperties}>
            <div className="event-text"><span>{event.text}</span><small><i className="project-dot" aria-hidden="true" />{event.project ?? '프로젝트 미지정'} · {event.start.label}{!milestone ? ` — ${event.end.label}` : ''}{event.done ? ' · 완료' : ''}</small>{event.warning && <small className="warning">{event.warning}</small>}</div>
            <div className="track" aria-label={`${milestone ? '하루 일정' : '기간 일정'} ${event.start.label}${milestone ? '' : `부터 ${event.end.label}까지`}`}>
              {ticks.map(offset => <span key={offset} className="grid-line" style={{ left: `${dayCenter(start + offset * DAY)}%` }} />)}
              {today >= start && today <= end && <span className="today-marker" style={{ left: `${dayCenter(today)}%` }} />}
              <span className={milestone ? 'milestone' : 'duration-bar'} title={`${event.text}: ${event.start.label} — ${event.end.label}`} style={{ left: `${milestone ? dayCenter(event.start.stamp) : left}%`, width: milestone ? undefined : `${width}%` }} />
            </div>
          </div>;
        })}
      </div>
    </div>
    {!visible.length && <div className="empty-state"><h2>{events.length ? '이 기간에는 일정이 없어요' : '아직 등록한 일정이 없어요'}</h2><p>{events.length ? '첫 일정 또는 다른 기간을 선택해보세요.' : '메모에서 할 일을 길게 눌러 일정에 추가하세요.'}</p><button onClick={onOpen}>메모로 가기</button></div>}
    {pending > 0 && <p className="timeline-footnote">등록한 {pending}개 일정의 날짜 제목을 확인하세요. 유효한 날짜를 입력하면 다시 표시됩니다.</p>}
    <div className="project-rail" role="navigation" aria-label="프로젝트 빠른 이동" ref={rail} data-no-swipe="true"
      onPointerDown={event => { if (event.button !== 0 || !event.isPrimary) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); scrub(event.clientY); }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event.clientY); }}
      onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); endScrub(); }}
      onPointerCancel={endScrub} onLostPointerCapture={endScrub}>
      {choices.map((project, index) => <button key={project ?? '__all'} className={actual === project ? 'selected' : ''} aria-label={label(project)} aria-current={actual === project ? 'page' : undefined}
        onClick={event => { if (event.detail === 0) { select(project); setAnchor(null); } }} onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const next = Math.max(0, Math.min(choices.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))); select(choices[next]); setAnchor(null); (rail.current?.children[next] as HTMLElement)?.focus(); }
        }}><span /></button>)}
    </div>
    {toast && <div className="project-toast" style={{ top: toast.y, right: toast.right }} role="status">{toast.text}</div>}
  </section>;
}
