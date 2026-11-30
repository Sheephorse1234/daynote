import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { groupsOf, line, displayText, parseHeading, sortedGroups, splitLine, type Line } from './model';

type Props = { lines: Line[]; disabled: boolean; onChange: (lines: Line[]) => void; onUndo: () => void; onRedo: () => void; onNotice: (text: string) => void; onSchedule: (id: string, enabled: boolean) => void; onProject: (id: string, text: string) => void };
export default function Editor({ lines, disabled, onChange, onUndo, onRedo, onNotice, onSchedule, onProject }: Props) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [contextMenu, setContextMenu] = useState<{ id: string; text: string; left: number; top: number } | null>(null);
  const selectionBlockedUntil = useRef(0);
  const pointerType = useRef('mouse');
  const [focused, setFocused] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocus = useRef<{ id: string; caret: number } | null>(null);
  const composing = useRef(false);
  const longPress = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const press = useRef<{ id: string; x: number; y: number; pointer: number; moved: boolean; fired: boolean; heading: boolean } | null>(null);
  const lastTap = useRef<{ id: string; time: number; x: number; y: number } | null>(null);
  const blockUntil = useRef(0);
  const current = useRef({ lines, onChange, disabled });
  current.current = { lines, onChange, disabled };
  const sorted = useMemo(() => sortedGroups(lines).flatMap(group => [...(group.heading ? [group.heading] : []), ...group.lines]), [lines]);
  const freeStart = useMemo(() => groupsOf(lines).find(group => !group.heading)?.lines[0]?.id, [lines]);
  const byId = useMemo(() => new Map(lines.map(row => [row.id, row])), [lines]);
  const displayed = useMemo(() => {
    if (!order) return sorted;
    const ids = new Set(order);
    return [...order.map(id => byId.get(id)).filter((row): row is Line => !!row), ...sorted.filter(row => !ids.has(row.id))];
  }, [order, sorted, byId]);
  const separators = useMemo(() => {
    const ids = new Set<string>(); let beforeHeading = false;
    for (let i = displayed.length - 1; i >= 0; i--) {
      const row = displayed[i];
      if (row.text.trim()) beforeHeading = !!parseHeading(row.text);
      else if (beforeHeading) ids.add(row.id);
    }
    return ids;
  }, [displayed]);
  const measured = useRef(new WeakMap<HTMLTextAreaElement, { value: string; width: number }>());
  function resizeInputs() {
    const changed = [...elements.current.values()].filter(input => {
      const previous = measured.current.get(input), width = input.clientWidth;
      if (!width || (previous?.value === input.value && previous.width === width)) return false;
      measured.current.set(input, { value: input.value, width }); return true;
    });
    changed.forEach(input => { input.style.height = 'auto'; });
    const heights = changed.map(input => Math.max(32, input.scrollHeight));
    changed.forEach((input, index) => { input.style.height = `${heights[index]}px`; });
  }
  const focus = (id: string, caret: number) => { pendingFocus.current = { id, caret }; setFocused(id); };
  useLayoutEffect(() => {
    resizeInputs();
    const next = pendingFocus.current;
    if (next) {
      const element = elements.current.get(next.id);
      element?.focus(); element?.setSelectionRange(next.caret, next.caret);
      pendingFocus.current = null;
    }
  }, [lines, focused]);
  useEffect(() => {
    let frame = 0, width = 0;
    const observer = new ResizeObserver(entries => {
      const next = entries[0].contentRect.width;
      if (next === width) return;
      width = next; cancelAnimationFrame(frame); frame = requestAnimationFrame(resizeInputs);
    });
    if (root.current) observer.observe(root.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  useEffect(() => () => clearTimeout(longPress.current), []);
  const cancelTimer = () => clearTimeout(longPress.current);
  function openMenu(id: string, selectedOnly = false) {
    if (disabled || composing.current || Date.now() < Math.max(blockUntil.current, selectionBlockedUntil.current)) return;
    const input = elements.current.get(id), row = current.current.lines.find(item => item.id === id);
    if (!input || !row || parseHeading(row.text) || !row.text.trim()) return;
    const selected = input.value.slice(input.selectionStart, input.selectionEnd).trim();
    if (selectedOnly && !selected) return;
    const rect = input.getBoundingClientRect();
    const viewport = window.visualViewport;
    const bottom = (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
    const leftEdge = viewport?.offsetLeft ?? 0;
    // Keep the touch toolbar above the keyboard, away from Safari's selection bubble.
    const anchor = pointerType.current === 'touch' && selected ? bottom - 64 : rect.bottom + 5;
    const top = Math.max((viewport?.offsetTop ?? 0) + 8, Math.min(anchor, bottom - 64));
    const left = Math.max(leftEdge + 8, Math.min(rect.left, leftEdge + (viewport?.width ?? window.innerWidth) - 290));
    setContextMenu(previous => previous?.id === id && previous.text === selected && previous.left === left && previous.top === top
      ? previous : { id, text: selected, left, top });
  }
  const menuActions = useRef({ openMenu });
  menuActions.current = { openMenu };
  useEffect(() => {
    let frame = 0;
    const syncSelection = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const entry = [...elements.current].find(([, input]) => input === document.activeElement);
        if (!entry) return;
        const [id, input] = entry;
        if (input.selectionStart !== input.selectionEnd) menuActions.current.openMenu(id, true);
        else setContextMenu(previous => previous?.text ? null : previous);
      });
    };
    const dismiss = (event: Event) => { if (!root.current?.contains(event.target as Node)) setContextMenu(null); };
    const reposition = () => { setContextMenu(previous => previous?.text ? previous : null); syncSelection(); };
    // Native selection handles do not consistently drive React's onSelect on iPad.
    // Capture both document-level (older Safari) and textarea-level notifications.
    document.addEventListener('selectionchange', syncSelection, true);
    document.addEventListener('select', syncSelection, true);
    document.addEventListener('pointerdown', dismiss);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', reposition);
    viewport?.addEventListener('scroll', reposition);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', syncSelection, true);
      document.removeEventListener('select', syncSelection, true);
      document.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      viewport?.removeEventListener('resize', reposition);
      viewport?.removeEventListener('scroll', reposition);
    };
  }, []);
  function insert(row: Line, start: number, end: number, text: string) {
    setContextMenu(null);
    const result = splitLine(lines, row.id, start, end, text);
    const newIds = result.lines.filter(item => !byId.has(item.id)).map(item => item.id);
    const ids = displayed.map(item => item.id), at = ids.indexOf(row.id);
    ids.splice(at + 1, 0, ...newIds); setOrder(ids);
    onChange(result.lines); focus(result.focusId, result.caret);
  }
  const inputActions = useRef({ insert });
  inputActions.current = { insert };
  useEffect(() => {
    const editor = root.current!;
    const beforeInput = (event: InputEvent) => {
      if (!event.cancelable || event.isComposing || composing.current || current.current.disabled
        || !['insertLineBreak', 'insertParagraph'].includes(event.inputType)) return;
      const entry = [...elements.current].find(([, input]) => input === event.target);
      if (!entry) return;
      const row = current.current.lines.find(row => row.id === entry[0]);
      if (!row) return;
      event.preventDefault(); inputActions.current.insert(row, entry[1].selectionStart, entry[1].selectionEnd, '\n');
    };
    editor.addEventListener('beforeinput', beforeInput);
    return () => editor.removeEventListener('beforeinput', beforeInput);
  }, []);
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>, row: Line) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { setContextMenu(null); return; }
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') { event.preventDefault(); openMenu(row.id); return; }
    const input = event.currentTarget, start = input.selectionStart, end = input.selectionEnd;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault(); event.shiftKey ? onRedo() : onUndo(); return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      onChange(lines.map(item => item.id === row.id ? parseHeading(row.text) ? { ...item, pinned: !item.pinned } : { ...item, done: !item.done } : item));
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); insert(row, start, end, '\n'); return; }
    const index = lines.findIndex(item => item.id === row.id);
    const displayIndex = displayed.findIndex(item => item.id === row.id);
    if (event.key === 'Backspace' && start === 0 && end === 0 && index > 0 && displayed[displayIndex - 1]?.id === lines[index - 1].id) {
      event.preventDefault(); const previous = lines[index - 1];
      onChange(lines.flatMap((item, i) => i === index ? [] : i === index - 1 ? [{ ...item, text: item.text + row.text }] : [item]));
      focus(previous.id, previous.text.length);
    } else if (event.key === 'Delete' && start === row.text.length && end === start && index < lines.length - 1 && displayed[displayIndex + 1]?.id === lines[index + 1].id) {
      event.preventDefault(); const next = lines[index + 1];
      onChange(lines.flatMap((item, i) => i === index + 1 ? [] : i === index ? [{ ...item, text: item.text + next.text }] : [item]));
      focus(row.id, start);
    } else if (event.key === 'ArrowUp' && start === 0 && displayed[displayIndex - 1]) {
      event.preventDefault(); const previous = displayed[displayIndex - 1]; focus(previous.id, previous.text.length);
    } else if (event.key === 'ArrowDown' && end === row.text.length && displayed[displayIndex + 1]) {
      event.preventDefault(); focus(displayed[displayIndex + 1].id, 0);
    }
  }
  function pointerDown(event: PointerEvent<HTMLTextAreaElement>, row: Line) {
    pointerType.current = event.pointerType;
    if (disabled || event.button !== 0 || !event.isPrimary) return;
    cancelTimer(); setContextMenu(null);
    press.current = { id: row.id, x: event.clientX, y: event.clientY, pointer: event.pointerId, moved: false, fired: false, heading: !!parseHeading(row.text) };
    longPress.current = setTimeout(() => {
      const gesture = press.current;
      if (!gesture || gesture.moved || current.current.disabled) return;
      gesture.fired = true;
      if (!gesture.heading) { lastTap.current = null; openMenu(gesture.id); return; }
      setContextMenu(null); selectionBlockedUntil.current = Date.now() + 1000;
      blockUntil.current = Date.now() + 1000;
      // Capture on the stable parent before reordering. Release/click cannot land on a moved paragraph.
      root.current?.setPointerCapture(gesture.pointer);
      (document.activeElement as HTMLElement)?.blur();
      const rows = current.current.lines;
      const target = rows.find(item => item.id === gesture.id);
      current.current.onChange(rows.map(item => item.id === gesture.id ? { ...item, pinned: !item.pinned } : item));
      setOrder(null); setFocused(null);
      onNotice(target?.pinned ? '날짜 그룹의 고정을 해제했습니다.' : '날짜 그룹을 맨 위에 고정했습니다.');
    }, 500);
  }
  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    cancelTimer(); const gesture = press.current; press.current = null;
    if (!gesture) return;
    if (gesture.fired) {
      // Only pinning consumes release. Task selection must keep Safari's native handles.
      if (gesture.heading) { event.preventDefault(); event.stopPropagation(); blockUntil.current = Date.now() + 650; }
      return;
    }
    if (gesture.moved || disabled || composing.current) { lastTap.current = null; return; }
    const row = lines.find(item => item.id === gesture.id);
    if (!row || parseHeading(row.text) || !row.text.trim()) return;
    const input = elements.current.get(row.id);
    const previous = lastTap.current, now = Date.now();
    if (previous && previous.id === row.id && now - previous.time < 320 && Math.hypot(previous.x - event.clientX, previous.y - event.clientY) < 24) {
      event.preventDefault(); lastTap.current = null; setContextMenu(null); selectionBlockedUntil.current = Date.now() + 400;
      onChange(lines.map(item => item.id === row.id ? { ...item, done: !item.done } : item));
      onNotice(row.done ? '완료를 취소했습니다.' : '이 줄을 완료했습니다.');
    } else if (!input || input.selectionStart === input.selectionEnd) lastTap.current = { id: row.id, time: now, x: event.clientX, y: event.clientY };
  }
  return <div ref={root} className="editor" aria-label="자유 메모 편집기"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setOrder(null); setFocused(null); setContextMenu(null); } }}
    onClickCapture={event => { if (Date.now() < blockUntil.current) { event.preventDefault(); event.stopPropagation(); (document.activeElement as HTMLElement)?.blur(); } }}
    onPointerDownCapture={event => { if (Date.now() < blockUntil.current) { event.preventDefault(); event.stopPropagation(); } }}
    onPointerMove={event => { const gesture = press.current; if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) { gesture.moved = true; cancelTimer(); } }}
    onPointerUpCapture={pointerUp} onPointerCancel={() => { cancelTimer(); press.current = null; lastTap.current = null; }}>
    {displayed.map((row, index) => {
      const day = parseHeading(row.text);
      const separator = separators.has(row.id) && focused !== row.id;
      return <div key={row.id} className={`note-line ${day ? 'date-line' : ''} ${day && index > 0 ? 'group-gap' : ''} ${row.done && !day ? 'done' : ''} ${separator ? 'collapsed-blank' : ''}`}>
        {row.id === freeStart && lines.some(item => parseHeading(item.text)) && <p className="free-label">자유 메모</p>}
        {day && row.pinned && <span className="pin-dot" title="상단 고정" aria-label="상단 고정">●</span>}
        <textarea ref={element => { if (element) elements.current.set(row.id, element); else elements.current.delete(row.id); }}
          aria-label={day ? `날짜 ${day.label}` : `메모 ${index + 1}`} rows={1} spellCheck={false} readOnly={disabled}
          value={focused !== row.id ? displayText(row.text) : row.text}
          placeholder={lines.length === 1 ? '날짜나 생각을 적어보세요…' : ''}
          onFocus={() => { if (Date.now() < blockUntil.current) { elements.current.get(row.id)?.blur(); return; } if (!order) setOrder(displayed.map(item => item.id)); setFocused(row.id); setContextMenu(null); }}
          onChange={event => { setContextMenu(null); const text = event.target.value; if (text.includes('\n')) insert(row, 0, row.text.length, text); else onChange(lines.map(item => item.id === row.id ? { ...item, text } : item)); }}
          onKeyDown={event => keyDown(event, row)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onPaste={event => { event.preventDefault(); insert(row, event.currentTarget.selectionStart, event.currentTarget.selectionEnd, event.clipboardData.getData('text/plain')); }}
          onPointerDown={event => pointerDown(event, row)}
          onSelect={() => openMenu(row.id, true)}
          onContextMenu={event => { if (day || pointerType.current === 'mouse') event.preventDefault(); if (!day) openMenu(row.id); }}
          onDoubleClick={event => { event.preventDefault(); setContextMenu(null); selectionBlockedUntil.current = Date.now() + 400; }} />
      </div>;
    })}
    {contextMenu && !disabled && byId.has(contextMenu.id) && <div className="task-menu" role="toolbar" aria-label="태스크 메뉴" data-no-swipe="true" style={{ left: contextMenu.left, top: contextMenu.top }}
      onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}>
      <button onClick={() => { onSchedule(contextMenu.id, !byId.get(contextMenu.id)!.schedule); setContextMenu(null); }}>{byId.get(contextMenu.id)!.schedule ? '일정에서 해제' : '일정에 추가'}</button>
      {contextMenu.text && <button onClick={() => { onProject(contextMenu.id, contextMenu.text); setContextMenu(null); }}>프로젝트</button>}
    </div>}
    <button className="write-more" aria-label="계속 쓰기" disabled={disabled} onClick={() => {
      const last = displayed.at(-1);
      if (last && !last.text) { focus(last.id, 0); return; }
      const added = line();
      const after = lines.findIndex(row => row.id === displayed.at(-1)?.id) + 1;
      onChange([...lines.slice(0, after), added, ...lines.slice(after)]);
      setOrder([...displayed.map(row => row.id), added.id]); focus(added.id, 0);
    }} />
  </div>;
}
