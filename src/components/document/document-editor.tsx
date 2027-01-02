'use client';

// 문서 에디터 본체(11 5.4, 03 FR-124·152). 툴바 버튼 활성은 서버 D-02 `allowedActions` 위에 클라이언트 조건(저장 안 한
// 변경 D-161, 요청 중, 원문 한도, 새 버전 도착)을 덧붙인다(11 7.1). 편집 상태는 컴포넌트 state, 임시본은 localStorage(9.6).
// 오른쪽 패널(AI 수정·버전·승인 이력)과 모달(생성·승인 7.3·수정 요청)은 `document-side-panel`·`document-dialogs`에 둔다.
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { ConfirmDialog } from '@/components/common/confirm-dialog';
import {
  ApproveDialog,
  GenerateDialog,
  RequestChangesDialog,
} from '@/components/document/document-dialogs';
import { DocumentSidePanel, type SidePanelTab } from '@/components/document/document-side-panel';
import { MarkdownEditor, type MarkdownEditorHandle } from '@/components/document/markdown-editor';
import { StatusBadge, VerdictBadge } from '@/components/document/status-badge';
import { Button } from '@/components/ui/button';
import {
  type InitialDocument,
  useApproveDocument,
  useDocumentEditor,
  useDocumentTransition,
  useGenerateDocument,
  useRequestDocumentChanges,
  useRevertDocument,
  useSaveDocumentContent,
} from '@/hooks/use-document-editor';
import { useCopyrightReport } from '@/hooks/use-copyright-reports';
import { countInputFilterFindings } from '@/hooks/use-input-filter-preview';
import { useCancelJob, useProjectQuery } from '@/hooks/use-project';
import { ApiError, NetworkError } from '@/lib/api-client';
import { normalizeNewlines } from '@/lib/text';
import { staleLine, versionLine } from '@/lib/ui/board';
import {
  BLOCKED_BANNER_MESSAGE,
  BLOCKED_CONTENT_UNCHANGED_MESSAGE,
  canHighlight,
  documentReportsQuery,
  firstBlockFinding,
  highlightRanges,
  type PanelFinding,
  reportHref,
  reportVersionIdOf,
  warnSummaries,
} from '@/lib/ui/copyright-panel';
import {
  INPUT_FILTER_CONFIRM_ACTION,
  INPUT_FILTER_CONFIRM_CANCEL,
  INPUT_FILTER_CONFIRM_TITLE,
  inputFilterConfirmMessage,
} from '@/lib/ui/input-filter';
import {
  documentDraftKey,
  type DocumentDraft,
  DRAFT_SAVE_INTERVAL_MS,
  draftRestoreMessage,
  FIRST_EDIT_CONFIRM_MESSAGE,
  formatLengthLine,
  isDirty,
  isEditorReadOnly,
  lengthStatus,
  needsFirstEditConfirm,
  outlineSections,
  parseDraft,
  restorableDraft,
  revertButtonState,
  TOOLBAR_BUTTON_LABELS,
  type ToolbarButton,
  toolbarButtonState,
  unplacedWarnings,
  visibleToolbarButtons,
} from '@/lib/ui/document-editor';
import { approvalSuccessMessages, approveMode } from '@/lib/ui/document-panels';
import {
  DOCUMENT_TYPE_CODES,
  DOCUMENT_TYPE_NAMES,
  type DocumentTypeCode,
} from '@/lib/ui/version-labels';
import { cn } from '@/lib/utils';

const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';
const LEAVE_CONFIRM_MESSAGE = '저장하지 않은 변경이 있습니다. 이동할까요?';
const DRAFT_QUOTA_MESSAGE = '브라우저 저장 공간이 부족해 임시 저장을 하지 못했습니다';

const errorMessage = (error: unknown): string =>
  error instanceof ApiError || error instanceof NetworkError ? error.message : UNEXPECTED_MESSAGE;

const isVersionConflict = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'VERSION_CONFLICT';

const isBlockedUnchanged = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'BLOCKED_CONTENT_UNCHANGED';

const kstTime = (ms: number): string =>
  new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(11, 19);

const readDraft = (key: string): DocumentDraft | null => {
  try {
    return parseDraft(window.localStorage.getItem(key), Date.now());
  } catch {
    return null;
  }
};

interface DocumentEditorProps {
  projectId: string;
  docType: DocumentTypeCode;
  archived: boolean;
  initial: InitialDocument;
}

const subscribeNothing = () => () => undefined;

// localStorage는 브라우저에만 있으므로 하이드레이션이 끝난 뒤 임시본을 한 번 읽어 복원 질문을 정한다(9.6).
export function DocumentEditor(props: Readonly<DocumentEditorProps>) {
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  if (!hydrated) return <EditorSkeleton />;
  const draft = restorableDraft(
    readDraft(documentDraftKey(props.projectId, props.docType)),
    props.initial.document.currentVersion?.content ?? '',
  );
  return <DocumentEditorBody {...props} initialDraft={draft} />;
}

export function EditorSkeleton() {
  return (
    <div aria-busy="true" aria-label="불러오는 중" className="flex flex-col gap-4">
      <div className="h-8 w-80 animate-pulse rounded bg-muted motion-reduce:animate-none" />
      <div className="h-96 animate-pulse rounded bg-muted motion-reduce:animate-none" />
    </div>
  );
}

function DocumentEditorBody({
  projectId,
  docType,
  archived,
  initial,
  initialDraft,
}: Readonly<DocumentEditorProps & { initialDraft: DocumentDraft | null }>) {
  const router = useRouter();
  const query = useDocumentEditor(projectId, docType, initial);
  const doc = query.data;
  const save = useSaveDocumentContent(projectId, docType);
  const transition = useDocumentTransition(projectId, docType);
  const cancel = useCancelJob(projectId);
  const generate = useGenerateDocument(projectId, docType);
  const approve = useApproveDocument(projectId, docType);
  const requestChanges = useRequestDocumentChanges(projectId, docType);
  const revert = useRevertDocument(projectId, docType);
  const project = useProjectQuery(projectId);
  const instructionRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const draftKey = documentDraftKey(projectId, docType);

  const serverContent = doc.currentVersion?.content ?? '';
  const serverVersionId = doc.currentVersion?.id ?? null;

  // 편집 기준(편집을 시작한 시점의 현재 버전, 08 1.8)과 그 원문, 화면 내용.
  const [base, setBase] = useState({ id: serverVersionId, content: serverContent });
  const [content, setContent] = useState(serverContent);
  const [writing, setWriting] = useState(serverVersionId !== null);
  const [confirmedOnce, setConfirmedOnce] = useState(false);
  const [confirmFirstEdit, setConfirmFirstEdit] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const [draftWarning, setDraftWarning] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState(initialDraft);
  const [leaveTarget, setLeaveTarget] = useState<string | null>(null);
  const [ownSavedVersionId, setOwnSavedVersionId] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<SidePanelTab>('revise');
  // 저작권 패널(06 FR-472): 보고 있는 보고서(null = 최신)와 강조 ↔ 카드 연동 대상
  const [viewedReportId, setViewedReportId] = useState<string | null>(null);
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  const [dialog, setDialog] = useState<'generate' | 'approve' | 'request_changes' | null>(null);
  // 입력 필터 전송 확인(06 FR-412): 발견 수와 [그대로 보내기] 때 보낼 동작
  const [filterConfirm, setFilterConfirm] = useState<{ count: number; send: () => void } | null>(
    null,
  );
  const queryClient = useQueryClient();

  const dirty = isDirty(content, base.content);

  // 11 9.6: 서버 현재 버전이 바뀜. 변경이 없으면 새 버전으로 교체하고, 있으면 편집을 두고 경고한다.
  const [seenVersionId, setSeenVersionId] = useState(serverVersionId);
  if (serverVersionId !== seenVersionId) {
    setSeenVersionId(serverVersionId);
    if (!dirty || !isDirty(content, serverContent)) {
      setBase({ id: serverVersionId, content: serverContent });
      setContent(serverContent);
      if (serverVersionId !== null) setWriting(true);
      const fromElsewhere = serverVersionId !== ownSavedVersionId;
      setNotice(
        fromElsewhere && doc.currentVersion !== null
          ? `새 버전 v${String(doc.currentVersion.versionNo)}을 불러왔습니다`
          : null,
      );
    }
  }
  const remoteNewer = dirty && serverVersionId !== base.id;

  const length = lengthStatus(content);
  const readOnly = isEditorReadOnly(doc, archived);
  const pending =
    save.isPending ||
    transition.isPending ||
    cancel.isPending ||
    generate.isPending ||
    approve.isPending ||
    requestChanges.isPending ||
    revert.isPending;
  const clientState = {
    pending,
    dirty,
    overLimit: length.level === 'over',
    remoteNewer,
    refetchPending: query.isFetching,
  };
  const sections = outlineSections(content, doc.structureWarnings);
  const loose = unplacedWarnings(sections, doc.structureWarnings);
  const buttons = visibleToolbarButtons(doc, archived);
  const mode = approveMode(doc.verdict);
  const reviseState = buttons.includes('revise')
    ? toolbarButtonState('revise', doc, clientState)
    : null;
  const revertState = revertButtonState(doc, clientState, archived);

  // 11 8.2 본문 강조: 검사한 버전 = 화면 버전이고 편집하지 않은 상태에서만 그린다.
  const latestReportId = doc.latestReport?.id ?? null;
  const report = useCopyrightReport(viewedReportId ?? latestReportId);
  const latestDetail = useCopyrightReport(latestReportId);
  const highlightOn =
    report.data !== undefined &&
    base.id === serverVersionId &&
    canHighlight(reportVersionIdOf(report.data), serverVersionId, dirty);
  const reportFindings = report.data?.findings;
  const highlights =
    highlightOn && reportFindings !== undefined ? highlightRanges(reportFindings, content) : [];

  const focusFinding = (finding: PanelFinding) => {
    setActiveFindingId(finding.id);
    const range = highlights.find((item) => item.findingId === finding.id);
    if (range !== undefined) editorRef.current?.scrollToRange(range.from, range.to);
  };

  // 11 7.5 [걸린 부분 보기]: 저작권 패널을 열고 첫 block finding으로 간다.
  const showBlocked = () => {
    setPanelTab('copyright');
    setViewedReportId(null);
    const first = firstBlockFinding(report.data?.findings ?? []);
    if (first !== null) focusFinding(first);
  };

  // 9.6 변경이 있을 때 5초마다 임시 저장.
  const latest = useRef({ content, baseId: base.id, baseNo: doc.currentVersionNo, dirty });
  useEffect(() => {
    latest.current = {
      content,
      baseId: base.id,
      baseNo: base.id === serverVersionId ? doc.currentVersionNo : null,
      dirty,
    };
  });
  useEffect(() => {
    if (readOnly) return;
    const timer = setInterval(() => {
      const { content: text, baseId, baseNo, dirty: changed } = latest.current;
      if (!changed) return;
      const now = Date.now();
      const draft: DocumentDraft = {
        baseVersionId: baseId,
        baseVersionNo: baseNo,
        content: text,
        savedAt: new Date(now).toISOString(),
      };
      try {
        window.localStorage.setItem(draftKey, JSON.stringify(draft));
        setDraftSavedAt(now);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError') {
          setDraftWarning(DRAFT_QUOTA_MESSAGE);
        }
      }
    }, DRAFT_SAVE_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [draftKey, readOnly]);

  // 9.6 페이지 이탈 경고
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => {
      window.removeEventListener('beforeunload', handler);
    };
  }, [dirty]);

  const runSave = () => {
    save.mutate(
      { content: normalizeNewlines(content), baseVersionId: base.id },
      {
        onSuccess: (data) => {
          window.localStorage.removeItem(draftKey);
          setDraftSavedAt(null);
          setNotice(data.changed ? null : '바뀐 내용이 없어 새 버전을 만들지 않았습니다');
          if (data.changed) {
            setOwnSavedVersionId(data.version.id);
            // 재조회 전까지 저장한 내용을 기준으로 삼아 dirty를 끈다.
            setBase({ id: data.version.id, content: normalizeNewlines(content) });
          } else {
            setBase((prev) => ({ ...prev, content: normalizeNewlines(content) }));
          }
        },
      },
    );
  };

  const requestSave = () => {
    if (!toolbarButtonState('save', doc, clientState).enabled) return;
    if (needsFirstEditConfirm(doc.status, confirmedOnce)) {
      setConfirmFirstEdit(true);
      return;
    }
    runSave();
  };

  const loadLatest = () => {
    save.reset();
    setBase({ id: serverVersionId, content: serverContent });
    setContent(serverContent);
  };

  // 9.6 충돌: 편집을 두고 기준 버전만 최신으로 바꿔 다시 저장할 수 있게 한다.
  const reapplyOnLatest = () => {
    save.reset();
    setBase({ id: serverVersionId, content: serverContent });
  };

  const onButton = (button: ToolbarButton) => {
    // 비활성은 `aria-disabled` + 클릭 무시(11 7.1-4)
    if (!toolbarButtonState(button, doc, clientState).enabled) return;
    switch (button) {
      case 'save':
        requestSave();
        return;
      case 'submit':
      case 'reconfirm':
        transition.mutate(button);
        return;
      case 'cancel_job':
        if (doc.activeJob !== null) {
          cancel.mutate(doc.activeJob.id, { onSettled: () => void query.refetch() });
        }
        return;
      case 'generate':
        generate.reset();
        setDialog('generate');
        return;
      case 'revise':
        setPanelTab('revise');
        // 패널이 그려진 뒤 입력창에 포커스
        setTimeout(() => instructionRef.current?.focus(), 0);
        return;
      case 'request_changes':
        requestChanges.reset();
        setDialog('request_changes');
        return;
      case 'approve':
        // `block`·미검사는 모달을 열지 않는다(11 7.3-2). 버튼은 서버 값으로 이미 비활성이다.
        if (mode === null) return;
        approve.reset();
        setDialog('approve');
        return;
    }
  };

  // 지시문 미리보기(P-08) 발견이 1건 이상이면 확인 모달을 거친다. 미리보기 실패는 0건으로 보고 그대로 보낸다.
  const sendWithFilterCheck = async (text: string, send: () => void) => {
    const count = await countInputFilterFindings(queryClient, [text], projectId);
    if (count > 0) setFilterConfirm({ count, send });
    else send();
  };

  const runGenerate = (extra: string) => {
    const text = extra.trim();
    void sendWithFilterCheck(text, () => {
      generate.mutate(
        text === '' ? { mode: 'generate' } : { mode: 'generate', instruction: text },
        {
          onSuccess: () => {
            setDialog(null);
            setNotice(null);
          },
        },
      );
    });
  };

  const sendRevise = () => {
    const text = instruction.trim();
    void sendWithFilterCheck(text, () => {
      generate.mutate(
        { mode: 'revise', instruction: text },
        {
          onSuccess: () => {
            setInstruction('');
            setNotice(null);
          },
        },
      );
    });
  };

  const runApprove = (reason: string) => {
    const gateWasOpen = project.data?.writingGate.open ?? false;
    approve.mutate(
      {
        ...(reason.trim() !== '' && { reason }),
        ...(doc.latestReport !== null && { reportId: doc.latestReport.id }),
      },
      {
        onSuccess: (data) => {
          setDialog(null);
          // 토스트 컴포넌트 전이라 상태 줄로 알린다(D-732 ⑥과 같은 방식).
          const messages = approvalSuccessMessages(data.impact, gateWasOpen);
          setNotice(messages.length === 0 ? '승인했습니다' : messages.join(' · '));
        },
      },
    );
  };

  const runRequestChanges = (reason: string) => {
    requestChanges.mutate(reason.trim() === '' ? {} : { reason }, {
      onSuccess: () => {
        setDialog(null);
        setNotice(null);
        // 03 FR-122: 수정 요청 직후 AI 수정 입력창에 사유를 미리 채운다(사용자가 편집 후 전송).
        if (reason.trim() !== '') setInstruction(reason.trim());
        setPanelTab('revise');
      },
    });
  };

  const runRevert = (versionId: string) => {
    revert.mutate(
      { versionId, baseVersionId: serverVersionId },
      {
        onSuccess: (data) => {
          window.localStorage.removeItem(draftKey);
          setNotice(data.changed ? null : '바뀐 내용이 없어 새 버전을 만들지 않았습니다');
          if (data.changed) setOwnSavedVersionId(data.version.id);
        },
      },
    );
  };

  const navigate = (href: string) => {
    if (dirty) setLeaveTarget(href);
    else router.push(href);
  };

  // 모달 안 요청 오류는 모달이 보인다(11 7.3-4). 모달을 닫은 뒤 남은 오류는 여기서 보인다.
  const actionError =
    save.error ??
    transition.error ??
    cancel.error ??
    revert.error ??
    (dialog === null ? (generate.error ?? approve.error ?? requestChanges.error) : null);
  const emptyDocument = doc.currentVersion === null && !writing;

  return (
    <div className="flex flex-col gap-4" data-testid="document-editor">
      <nav aria-label="기획 문서" className="flex flex-wrap gap-1">
        {DOCUMENT_TYPE_CODES.map((type) => {
          const href = `/projects/${projectId}/documents/${type}`;
          const current = type === docType;
          return (
            <Link
              key={type}
              href={href}
              aria-current={current ? 'page' : undefined}
              onClick={(event) => {
                if (current) return;
                event.preventDefault();
                navigate(href);
              }}
              className={cn(
                'rounded-md border px-2 py-1 text-sm',
                current ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-accent',
              )}
            >
              {DOCUMENT_TYPE_NAMES[type].split(' ')[0]}
              {current && dirty ? <span aria-label="저장 안 한 변경">*</span> : null}
            </Link>
          );
        })}
      </nav>

      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{DOCUMENT_TYPE_NAMES[docType]}</h1>
          <StatusBadge status={doc.status} />
          <span className="text-sm text-muted-foreground" data-testid="version-line">
            {versionLine(doc)}
          </span>
          <VerdictBadge verdict={doc.verdict} />
        </div>
        {buttons.length === 0 ? null : (
          <div role="toolbar" aria-label="문서 행위" className="flex flex-wrap gap-2">
            {buttons.map((button) => {
              const state = toolbarButtonState(button, doc, clientState);
              const reasonId = `doc-action-reason-${button}`;
              const busy =
                (button === 'save' && save.isPending) ||
                ((button === 'submit' || button === 'reconfirm') &&
                  transition.isPending &&
                  transition.variables === button) ||
                (button === 'cancel_job' && cancel.isPending) ||
                (button === 'generate' && generate.isPending && dialog === 'generate') ||
                (button === 'approve' && approve.isPending) ||
                (button === 'request_changes' && requestChanges.isPending);
              return (
                <span key={button} className="group relative">
                  <Button
                    size="sm"
                    variant={button === 'save' ? 'default' : 'outline'}
                    data-action={button}
                    aria-disabled={state.enabled ? undefined : 'true'}
                    aria-describedby={state.reason === null ? undefined : reasonId}
                    aria-busy={busy ? 'true' : undefined}
                    className={cn(!state.enabled && 'cursor-not-allowed opacity-50')}
                    onClick={() => {
                      onButton(button);
                    }}
                  >
                    {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                    {TOOLBAR_BUTTON_LABELS[button]}
                  </Button>
                  {state.reason === null ? null : (
                    <span
                      id={reasonId}
                      role="tooltip"
                      className="pointer-events-none absolute top-full left-0 z-10 mt-1 hidden w-max max-w-64 rounded bg-foreground px-2 py-1 text-xs text-background group-focus-within:block group-hover:block"
                    >
                      {state.reason}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </header>

      <div className="flex flex-col gap-2">
        {doc.stale === null ? null : (
          <p
            role="status"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm"
          >
            재검토 필요: {staleLine(doc.stale)}
            {doc.approvedVersionNo === null
              ? null
              : ` · 승인본(v${String(doc.approvedVersionNo)})을 보고 있습니다`}
          </p>
        )}
        {doc.basisFresh || doc.currentVersion === null ? null : (
          <p
            role="status"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm"
          >
            앞 문서가 바뀌었습니다. 다시 제출하세요
          </p>
        )}
        {remoteNewer && !isVersionConflict(save.error) ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm"
          >
            {`다른 곳에서 새 버전${doc.currentVersion === null ? '' : ` v${String(doc.currentVersion.versionNo)}`}이 저장되었습니다`}
            <Button size="xs" variant="outline" onClick={loadLatest}>
              내 편집 버리고 최신 불러오기
            </Button>
          </div>
        ) : null}
        {doc.status === 'blocked' ? (
          <div
            role="alert"
            data-testid="blocked-banner"
            className="flex flex-wrap items-center gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"
          >
            <span>{BLOCKED_BANNER_MESSAGE}</span>
            <Button size="xs" variant="outline" onClick={showBlocked}>
              걸린 부분 보기
            </Button>
            {buttons.includes('generate') ? (
              <Button
                size="xs"
                variant="outline"
                aria-disabled={
                  toolbarButtonState('generate', doc, clientState).enabled ? undefined : 'true'
                }
                onClick={() => {
                  onButton('generate');
                }}
              >
                차단 사유 반영해 다시 생성
              </Button>
            ) : null}
          </div>
        ) : null}
        {isBlockedUnchanged(actionError) ? (
          <p role="alert" className="text-sm text-destructive">
            {BLOCKED_CONTENT_UNCHANGED_MESSAGE}
          </p>
        ) : null}
        {isVersionConflict(save.error) ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
          >
            다른 곳에서 새 버전이 저장되었습니다.
            <Button size="xs" variant="outline" onClick={reapplyOnLatest}>
              내 편집을 최신 버전 위에 다시 적용
            </Button>
            <Button size="xs" variant="outline" onClick={loadLatest}>
              최신 내용 불러오기
            </Button>
          </div>
        ) : actionError === null || isBlockedUnchanged(actionError) ? null : (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(actionError)}
          </p>
        )}
        {notice === null ? null : (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[12rem_minmax(0,1fr)_20rem]">
        <aside aria-label="목차" className="flex flex-col gap-1 text-sm">
          {sections.length === 0 ? (
            <p className="text-muted-foreground">목차 없음</p>
          ) : (
            <ol className="flex flex-col gap-1">
              {sections.map((section) => (
                <li key={`${String(section.line)}-${section.title}`}>
                  <button
                    type="button"
                    className="text-left hover:underline"
                    onClick={() => {
                      editorRef.current?.scrollToLine(section.line);
                    }}
                  >
                    ## {section.title}
                    {section.warnings.length === 0 ? null : (
                      <span
                        className="ml-1 text-amber-700"
                        title={section.warnings.map((warning) => warning.message).join('\n')}
                        aria-label={`구조 경고 ${String(section.warnings.length)}건`}
                      >
                        ⚠
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {loose.length === 0 ? null : (
            <ul className="mt-2 flex flex-col gap-1 text-amber-800" aria-label="구조 경고">
              {loose.map((warning) => (
                <li key={`${warning.code}-${warning.section}`}>⚠ {warning.message}</li>
              ))}
            </ul>
          )}
        </aside>

        <section aria-label="본문" className="flex min-w-0 flex-col gap-2">
          {emptyDocument ? (
            <div className="flex flex-col items-start gap-2 rounded-md border border-dashed p-6">
              <p className="font-medium">아직 내용이 없습니다.</p>
              {readOnly ? null : (
                <div className="flex flex-wrap gap-2">
                  {buttons.includes('generate') ? (
                    <EmptyGenerateButton
                      state={toolbarButtonState('generate', doc, clientState)}
                      onClick={() => {
                        onButton('generate');
                      }}
                    />
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setWriting(true);
                    }}
                  >
                    직접 쓰기
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <MarkdownEditor
              ref={editorRef}
              value={content}
              readOnly={readOnly}
              label={`${DOCUMENT_TYPE_NAMES[docType]} 본문`}
              onChange={setContent}
              onSave={requestSave}
              highlights={highlights}
              onHighlightClick={(findingId) => {
                setPanelTab('copyright');
                setActiveFindingId(findingId);
              }}
            />
          )}
          <footer
            data-testid="editor-status-bar"
            className="flex flex-wrap gap-x-2 text-xs text-muted-foreground"
          >
            <span
              className={cn(
                length.level === 'warn' && 'text-orange-600',
                length.level === 'over' && 'text-destructive',
              )}
            >
              {formatLengthLine(length)}
            </span>
            {draftSavedAt === null ? null : <span>· 임시 저장됨 {kstTime(draftSavedAt)}</span>}
            {draftWarning === null ? null : (
              <span className="text-orange-600">· {draftWarning}</span>
            )}
          </footer>
        </section>

        <DocumentSidePanel
          projectId={projectId}
          docType={docType}
          currentVersionId={serverVersionId}
          tab={panelTab}
          onTab={setPanelTab}
          instruction={instruction}
          onInstruction={setInstruction}
          instructionRef={instructionRef}
          reviseState={reviseState}
          reviseBusy={generate.isPending && dialog === null}
          onSendRevise={sendRevise}
          revertState={revertState}
          revertBusy={revert.isPending}
          onRevert={runRevert}
          copyright={{
            projectId,
            verdict: doc.verdict,
            currentVersionId: serverVersionId,
            latestReportId,
            reportsFilter: documentReportsQuery(docType),
            viewedReportId,
            onViewReport: setViewedReportId,
            dirty,
            activeFindingId,
            onFindingClick: focusFinding,
          }}
        />
      </div>

      {dialog === 'generate' ? (
        <GenerateDialog
          open
          projectId={projectId}
          hasVersion={doc.currentVersion !== null}
          busy={generate.isPending}
          error={generate.error === null ? null : errorMessage(generate.error)}
          onConfirm={runGenerate}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === 'approve' && mode !== null ? (
        <ApproveDialog
          open
          docName={DOCUMENT_TYPE_NAMES[docType]}
          mode={mode}
          impact={doc.approvalImpact}
          warnings={warnSummaries(latestDetail.data?.findings ?? [])}
          reportLink={latestReportId === null ? null : reportHref(projectId, latestReportId)}
          busy={approve.isPending}
          error={approve.error === null ? null : errorMessage(approve.error)}
          onConfirm={runApprove}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === 'request_changes' ? (
        <RequestChangesDialog
          open
          busy={requestChanges.isPending}
          error={requestChanges.error === null ? null : errorMessage(requestChanges.error)}
          onConfirm={runRequestChanges}
          onClose={() => {
            setDialog(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={filterConfirm !== null}
        title={INPUT_FILTER_CONFIRM_TITLE}
        description={inputFilterConfirmMessage(filterConfirm?.count ?? 0)}
        cancelLabel={INPUT_FILTER_CONFIRM_CANCEL}
        confirmLabel={INPUT_FILTER_CONFIRM_ACTION}
        onCancel={() => {
          setFilterConfirm(null);
        }}
        onConfirm={() => {
          const pending = filterConfirm;
          setFilterConfirm(null);
          pending?.send();
        }}
      />
      <ConfirmDialog
        open={confirmFirstEdit}
        title="저장"
        description={FIRST_EDIT_CONFIRM_MESSAGE}
        confirmLabel="저장"
        onCancel={() => {
          setConfirmFirstEdit(false);
        }}
        onConfirm={() => {
          setConfirmFirstEdit(false);
          setConfirmedOnce(true);
          runSave();
        }}
      />
      <ConfirmDialog
        open={pendingDraft !== null}
        title="임시본 복원"
        description={
          pendingDraft === null ? '' : draftRestoreMessage(pendingDraft, doc.currentVersion)
        }
        confirmLabel="복원"
        cancelLabel="버리기"
        onCancel={() => {
          window.localStorage.removeItem(draftKey);
          setPendingDraft(null);
        }}
        onConfirm={() => {
          // 임시본 내용을 현재 버전 위의 편집으로 복원한다(기준 버전은 현재 버전).
          if (pendingDraft !== null) {
            setContent(pendingDraft.content);
            setWriting(true);
          }
          setPendingDraft(null);
        }}
      />
      <ConfirmDialog
        open={leaveTarget !== null}
        title="문서 이동"
        description={LEAVE_CONFIRM_MESSAGE}
        confirmLabel="이동"
        onCancel={() => {
          setLeaveTarget(null);
        }}
        onConfirm={() => {
          // 이동해도 임시본은 남긴다(11 5.4 문서 이동).
          const target = leaveTarget;
          setLeaveTarget(null);
          if (target !== null) router.push(target);
        }}
      />
    </div>
  );
}

// 11 5.4 빈 상태 [AI로 생성하기]. 의존 미승인이면 비활성 + 서버 이유 문구(03 FR-152).
function EmptyGenerateButton({
  state,
  onClick,
}: Readonly<{ state: { enabled: boolean; reason: string | null }; onClick: () => void }>) {
  return (
    <span className="flex flex-col gap-1">
      <Button
        size="sm"
        aria-disabled={state.enabled ? undefined : 'true'}
        aria-describedby={state.reason === null ? undefined : 'empty-generate-reason'}
        className={cn(!state.enabled && 'cursor-not-allowed opacity-50')}
        onClick={() => {
          if (state.enabled) onClick();
        }}
      >
        AI로 생성하기
      </Button>
      {state.reason === null ? null : (
        <span id="empty-generate-reason" className="text-xs text-muted-foreground">
          {state.reason}
        </span>
      )}
    </span>
  );
}
