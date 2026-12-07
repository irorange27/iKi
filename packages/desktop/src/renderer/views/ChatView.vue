<template>
  <div class="flex h-full min-h-0 app-background app-text">
    <Sidebar
      :workspace-locked="isWorkspaceLocked"
      @thread-selected="selectThread"
      @new-chat="handleNewChat"
      @new-work="handleNewWork"
      @thread-deleted="handleThreadDeleted"
    />

    <!-- Stationary top-left chrome anchored right next to the macOS traffic lights.
         Placed after Sidebar in DOM order with no underlying drag region so native
         macOS mouse clicks always reach the button cleanly. -->
    <div class="chat-chrome-controls">
      <button
        class="chat-chrome-btn"
        type="button"
        :aria-label="t('chat.sidebar.toggle')"
        :aria-expanded="sidebar.isExpanded.value"
        :title="t('chat.sidebar.toggle')"
        @click="sidebar.toggle"
      >
        <PanelLeftDashed :size="16" />
      </button>
      <button
        class="chat-chrome-btn chat-chrome-new-chat"
        :class="{ 'is-visible': sidebar.isCollapsed.value }"
        type="button"
        :aria-hidden="!sidebar.isCollapsed.value"
        :tabindex="sidebar.isCollapsed.value ? 0 : -1"
        :aria-label="t('chat.sidebar.newChat')"
        :title="t('chat.sidebar.newChat')"
        @click="handleNewChat"
      >
        <SquarePen :size="16" />
      </button>
    </div>

    <!-- Main Content -->
    <div class="chat-content-column flex min-h-0 min-w-0 flex-1 flex-col">
      <!-- Header: conversation title row + view tabs. The hairline under the
           block closes the header, mirroring the sidebar's quiet separation.
           With the sidebar folded, the title row glides cleanly past the
           stationary chrome controls in lockstep with the sidebar width. -->
      <header
        class="chat-header"
        :class="{ 'chat-header-leading-clear': sidebar.isCollapsed.value }"
      >
        <div class="chat-header-title-row">
          <!-- Read-only top-left context breadcrumb: current workspace + thread title. -->
          <div
            class="chat-header-workspace-readonly"
            :class="{ 'is-empty': !activeWorkspace }"
            :title="activeWorkspace?.path || t('chat.workspace.noWorkspace')"
          >
            <FolderOpen class="chat-header-workspace-icon" :size="13" aria-hidden="true" />
            <span class="chat-header-workspace-name">
              {{ activeWorkspace?.name || t('chat.workspace.noWorkspace') }}
            </span>
            <span v-if="activeWorkspace?.path" class="chat-header-workspace-path">
              {{ formatCompactWorkspacePath(activeWorkspace.path) }}
            </span>
          </div>
          <span class="chat-header-sep" aria-hidden="true">/</span>
          <h1
            class="chat-header-title"
            :class="{ 'is-placeholder': !currentThread }"
            :title="currentThread?.title || t('chat.sidebar.newChat')"
          >
            {{ currentThread?.title || t('chat.sidebar.newChat') }}
          </h1>
          <span v-if="currentThreadOrigin?.isExternal" class="thread-origin-chip">
            {{ currentThreadOrigin.channelLabel || currentThreadOrigin.sourceLabel || 'External' }}
          </span>
          <span v-if="showMessageCount" class="chat-header-meta">
            {{ t('chat.messagesCount', { count: chatMessages.length }) }}
          </span>
          <div class="chat-header-drag-spacer" aria-hidden="true"></div>
        </div>

        <div
          v-if="currentThread"
          class="chat-view-tabs flex h-9 shrink-0 items-end gap-5"
          role="tablist"
          :aria-label="t('chat.runs.views')"
        >
        <button
          id="chat-tab"
          type="button"
          role="tab"
          class="ui-tab h-full"
          :aria-selected="!showRunPanel"
          :tabindex="showRunPanel ? -1 : 0"
          aria-controls="chat-panel"
          @click="showRunPanel = false"
          @keydown.right.prevent="
            showRunPanel = true;
            focusViewTab('trajectory-tab');
          "
        >
          {{ t('chat.runs.chat') }}
        </button>
        <button
          id="trajectory-tab"
          type="button"
          role="tab"
          class="ui-tab h-full"
          :aria-selected="showRunPanel"
          :tabindex="showRunPanel ? 0 : -1"
          aria-controls="trajectory-panel"
          @click="showRunPanel = true"
          @keydown.left.prevent="
            showRunPanel = false;
            focusViewTab('chat-tab');
          "
        >
          {{ t('chat.runs.title') }}
        </button>
        </div>
      </header>
      <TrajectoryView
        v-if="trajectoryMounted"
        v-show="showRunPanel"
        :active="showRunPanel"
        id="trajectory-panel"
        role="tabpanel"
        aria-labelledby="trajectory-tab"
        class="min-h-0 min-w-0 flex-1"
        :thread-id="currentThread?.id ?? null"
        @close="showRunPanel = false"
      />

      <!-- Main Area -->
      <div
        v-show="!showRunPanel"
        id="chat-panel"
        role="tabpanel"
        aria-labelledby="chat-tab"
        class="chat-main-wrap relative flex min-h-0 min-w-0 flex-1"
      >
        <div
          class="chat-main-area ui-scrollbar flex min-h-0 min-w-0 flex-1 overflow-y-auto"
          :class="showWelcomeScreen ? 'chat-main-area-welcome' : 'items-center justify-center'"
          ref="messagesContainer"
          @scroll="handleMessagesScroll"
        >
          <WelcomeScreen
            v-if="showWelcomeScreen"
            :active-model="currentModel"
            :active-provider-id="currentProviderId"
            @compose-starter="handleComposeStarter"
          />

          <!-- Messages List -->
          <div v-else class="messages-area w-full h-full min-w-0">
            <div v-if="externalThreadNotice" class="thread-origin-banner">
              {{ externalThreadNotice }}
            </div>
            <!-- Delegation only: it forwards clicks to the copy <button> that the
                 markdown plugin renders inside, which is natively keyboard
                 operable. The container itself is not a control. -->
            <div
              class="messages-container"
              data-a11y-delegated-click
              @click="handleMarkdownClick"
            >
              <ChatMessageItem
                v-for="(m, index) in chatMessages"
                :key="m.id"
                :message="m"
                :message-index="index"
                :active-assistant-message-id="chatInstance.activeAssistantMessageId.value"
                :turn-highlight-ids="turnHighlightIds"
                :approval-processing="isApprovalProcessing"
                :get-mcp-server-label="getMcpServerLabel"
                @approve-tool="handleToolApprovalEvent"
                @regenerate-user-message="regenerateMessage"
                @edit-user-message="beginEditMessage"
              />
            </div>
          </div>
        </div>

        <!-- Fixed turn rail: one thin line per turn, pinned to the left edge
             and vertically centered regardless of scroll. All lines share the
             same length; hovering one lengthens/tints it AND highlights the
             corresponding turn in the conversation. Click jumps to it. -->
        <div v-if="turnMarkers.length > 0" class="turn-rail">
          <button
            v-for="messageId in turnMarkers"
            :key="messageId"
            class="turn-rail-mark"
            type="button"
            :aria-label="t('chat.turnPreview.jump')"
            :title="t('chat.turnPreview.jump')"
            @click="jumpToTurn(messageId)"
            @mouseenter="showTurnPreviewFromRail($event, messageId)"
            @mouseleave="scheduleTurnPreviewHide"
          >
            <span></span>
          </button>
        </div>
      </div>

      <!-- Input Area -->
      <div class="composer-area">
        <div v-if="editingUserMessageId" class="edit-banner">
          <div class="edit-banner-text">
            <strong>{{ t('chat.editingBanner.title') }}</strong>
            {{ t('chat.editingBanner.body') }}
          </div>
          <button class="edit-banner-cancel" type="button" @click="cancelEditing">
            {{ t('common.cancel') }}
          </button>
        </div>
        <WorkspaceSelector :locked="isWorkspaceLocked" />
        <ChatInput
          ref="chatInputRef"
          :thread-id="currentThread?.id || ''"
          :approval-policy="currentApprovalPolicy"
          :latest-token-usage="latestAssistantTokenUsage"
          :session-perf-stats="sessionPerfStats"
          :prepare-message-send="prepareMessageSend"
          :submit-turn="submitTurn"
          @new-chat-requested="handleNewChat"
          @clear-thread-requested="handleClearCurrentThread"
        />
        <ChatSessionStatsBar :stats="sessionPerfStats" />
      </div>
    </div>
    <TurnPreviewCard
      :anchor="turnPreview?.anchor ?? null"
      :messages="turnPreview?.messages ?? null"
      @activate="activateTurnPreview"
      @mouse-enter="cancelTurnPreviewHide"
      @mouse-leave="scheduleTurnPreviewHide"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, nextTick, watch, onBeforeUnmount, onMounted } from 'vue';
import { FolderOpen, PanelLeftDashed, SquarePen } from '@lucide/vue';
import { storeToRefs } from 'pinia';
import Sidebar from '../components/Sidebar.vue';
import WelcomeScreen from '../components/WelcomeScreen.vue';
import WorkspaceSelector from '../components/WorkspaceSelector.vue';
import { useSidebar } from '../composables/useSidebar';
import { formatCompactWorkspacePath, useWorkspaces } from '../composables/useWorkspaces';
import ChatInput from '../components/ChatInput.vue';
import ChatMessageItem from '../components/chat/ChatMessageItem.vue';
import ChatSessionStatsBar from '../components/chat/ChatSessionStatsBar.vue';
import TurnPreviewCard from '../components/chat/TurnPreviewCard.vue';
import TrajectoryView from './TrajectoryView.vue';
import { useI18n } from '../i18n';
import { useChatUsage } from '../composables/useChatUsage';
import { createChatInstance } from '../modules/chat/chat_instance';
import { createPrefixedId } from '@iki/core/utils/id';
import { useTurnRail } from '../composables/useTurnRail';
import { useChatViewLifecycle } from '../composables/useChatViewLifecycle';
import { useConfigStore } from '../store/config';
import { useThreadSessionStore } from '../store/thread_session';
import { useMarkdownCopy } from '../composables/useMarkdownCopy';
import { useChatStreaming } from '../composables/useChatStreaming';
import { useToolMetadata } from '../composables/useToolMetadata';
import { getThreadOriginInfo } from '../modules/chat/thread_origin';
import { getElectronAPI } from '../services/electron_api';
import type { ChatUiMessage } from '@iki/llm/message/message_parts';

type ChatInputExpose = {
  setDraftMessage: (
    text: string,
    options?: { focus?: boolean; select?: boolean }
  ) => Promise<void> | void;
  replaceDraftMessageAndSend: (
    text: string,
    options?: { focus?: boolean; select?: boolean }
  ) => Promise<void> | void;
};

const electronAPI = getElectronAPI();
const { t } = useI18n();

const configStore = useConfigStore();
const threadSession = useThreadSessionStore();
const preferredDraftModel = computed(() => configStore.config?.chat?.composer?.preferredModel);
const preferredDraftProviderId = computed(
  () => configStore.config?.chat?.composer?.preferredProviderId
);

const persistDraftModelSelection = async (selection: {
  model: string;
  providerId: string | null;
}) => {
  if (!configStore.initialized) {
    await configStore.initialize();
  }

  const preferredModel = selection.model.trim();
  const preferredProviderId = typeof selection.providerId === 'string' ? selection.providerId : '';
  const currentSelection = configStore.config.chat.composer;
  if (
    currentSelection.preferredModel === preferredModel &&
    currentSelection.preferredProviderId === preferredProviderId
  ) {
    return;
  }

  configStore.setChatComposerSelection({
    preferredModel,
    preferredProviderId,
  });
  await configStore.saveConfig();
};

const chatInstance = createChatInstance({
  electronAPI,
  generateId: () => createPrefixedId('msg'),
  getCurrentThreadId: () => currentThread.value?.id || null,
  onAssistantMessagePersisted: params => handleAssistantMessagePersisted(params),
  onStreamActivity: () => scheduleFollowScroll(),
});
const chat = chatInstance.chat;
const messageStore = chatInstance.messageStore;
const chatMessages = computed<ChatUiMessage[]>(() => {
  void messageStore.revision;
  return [...chat.messages];
});
const messagesContainer = ref<HTMLElement | null>(null);
const chatInputRef = ref<ChatInputExpose | null>(null);
const showRunPanel = ref(false);
const trajectoryMounted = ref(false);
watch(showRunPanel, visible => {
  if (visible) trajectoryMounted.value = true;
});
const focusViewTab = (id: string) => {
  void nextTick(() => document.getElementById(id)?.focus());
};

const usageChunkTick = ref(0);
let usageRefreshTimer: ReturnType<typeof setTimeout> | null = null;
const removeUsageListener = chatInstance.transport.onChunk(chunk => {
  if (chunk.type !== 'data-token-usage' || usageRefreshTimer !== null) return;
  usageRefreshTimer = setTimeout(() => {
    usageRefreshTimer = null;
    usageChunkTick.value += 1;
  }, 0);
});
onBeforeUnmount(() => {
  removeUsageListener();
  if (usageRefreshTimer !== null) clearTimeout(usageRefreshTimer);
});
watch(chatInstance.status, status => {
  if (status === 'ready' || status === 'error') usageChunkTick.value += 1;
});

const createMessageId = () => createPrefixedId('msg');
const { handleMarkdownClick } = useMarkdownCopy();
const sidebar = useSidebar();
const { selectedWorkspace: activeWorkspace, loadWorkspaces } = useWorkspaces();
onMounted(() => {
  void loadWorkspaces();
});
const { loadToolSources, getMcpServerLabel } = useToolMetadata({
  electronAPI,
});

const { latestAssistantTokenUsage, sessionPerfStats } = useChatUsage(
  () => chat.messages,
  () => messageStore.revision,
  usageChunkTick
);

const showMessageCount = computed(() => chatMessages.value.length > 0);
const showWelcomeScreen = computed(() => showWelcome.value && chatMessages.value.length === 0);
const isStreamingActive = computed(
  () => chatInstance.status.value === 'submitted' || chatInstance.status.value === 'streaming'
);
const isWorkspaceLocked = computed(() => {
  if (isStreamingActive.value) return true;
  if (!currentThread.value?.id || chatMessages.value.length === 0) return false;
  const boundWorkspaceId =
    typeof currentThread.value.workspace_id === 'string'
      ? currentThread.value.workspace_id.trim()
      : '';
  return boundWorkspaceId.length > 0;
});

const currentThreadOrigin = computed(() =>
  currentThread.value ? getThreadOriginInfo(currentThread.value) : null
);

const externalThreadNotice = computed(() => {
  const origin = currentThreadOrigin.value;
  if (!origin?.isExternal) return '';

  const channelLabel =
    origin.channelLabel || origin.sourceLabel || t('chat.external.defaultChannelLabel');
  return t('chat.external.notice', { channel: channelLabel });
});

const handleToolApprovalEvent = (payload: {
  approved: boolean;
  message: ChatUiMessage;
  part: unknown;
}) => {
  void handleToolApproval(payload.message, payload.part, payload.approved);
};

const FOLLOW_TAIL_THRESHOLD_PX = 40;
let pinnedToBottom = true;
let followScrollRaf: number | null = null;

const handleMessagesScroll = () => {
  const el = messagesContainer.value;
  if (!el) return;
  pinnedToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_TAIL_THRESHOLD_PX;
};

const scheduleFollowScroll = () => {
  if (!pinnedToBottom || followScrollRaf !== null) return;
  followScrollRaf = requestAnimationFrame(() => {
    followScrollRaf = null;
    const el = messagesContainer.value;
    if (el && pinnedToBottom) el.scrollTop = el.scrollHeight;
  });
};

const scrollToBottom = () => {
  pinnedToBottom = true;
  nextTick(() => {
    if (messagesContainer.value) {
      messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
    }
  });
};

onBeforeUnmount(() => {
  if (followScrollRaf !== null) cancelAnimationFrame(followScrollRaf);
});

const { currentThread, currentModel, currentProviderId, currentApprovalPolicy, showWelcome } =
  storeToRefs(threadSession);
const {
  dismissWelcome,
  refreshThreads,
  createNewThread,
  ensureWorkspaceForCurrentThread,
  getCurrentThreadId,
  handleAssistantMessagePersisted,
  handleAwaiterPush,
} = threadSession;
const selectThreadBase = threadSession.selectThread;

watch(
  () => currentThread.value?.id,
  id => {
    if (!id) showRunPanel.value = false;
  },
  { flush: 'sync' }
);

const {
  turnPreview,
  turnMarkers,
  turnHighlightIds,
  cancelTurnPreviewHide,
  scheduleTurnPreviewHide,
  showTurnPreviewFromRail,
  jumpToTurn,
  activateTurnPreview,
} = useTurnRail(
  chatMessages,
  messagesContainer,
  computed(() => currentThread.value?.id),
  computed(() => !showRunPanel.value)
);
const handleThreadDeletedBase = threadSession.handleThreadDeleted;
const handleNewChatBase = threadSession.handleNewChat;
const clearCurrentThreadBase = threadSession.clearCurrentThread;

const handleNewWork = async (workspaceId: string) => {
  await threadSession.createNewThread({ mode: 'work', workspaceId });
};

threadSession.initRuntime({
  electronAPI,
  messageStore,
  scrollToBottom,
  preferredDraftModel,
  preferredDraftProviderId,
  persistDraftModelSelection,
});

const streaming = useChatStreaming({
  electronAPI,
  chatInstance,
  messageStore,
  createMessageId,
  scrollToBottom,
  getCurrentThreadId,
  onAssistantMessagePersisted: handleAssistantMessagePersisted,
  currentThread,
  currentModel,
  showWelcome,
  createNewThread,
  clearCurrentThread: clearCurrentThreadBase,
  ensureWorkspaceForCurrentThread,
  selectThread: selectThreadBase,
  handleThreadDeleted: handleThreadDeletedBase,
  handleNewChat: handleNewChatBase,
});

const editingUserMessageId = streaming.editingUserMessageId;
const isApprovalProcessing = chatInstance.isApprovalProcessing;
const handleToolApproval = chatInstance.handleToolApproval;
const prepareMessageSend = streaming.prepareMessageSend;
const submitTurn = streaming.submitTurn;
const selectThread = streaming.selectThread;
const handleThreadDeleted = streaming.handleThreadDeleted;
const handleNewChat = streaming.handleNewChat;
const handleClearCurrentThread = streaming.handleClearCurrentThread;

const beginEditMessage = async (message: ChatUiMessage) => {
  const setDraft = async (text: string) => {
    await chatInputRef.value?.setDraftMessage(text, { focus: true, select: true });
  };
  await streaming.beginEditMessage(message, setDraft);
};

const regenerateMessage = async (message: ChatUiMessage) => {
  const setDraftAndSend = async (text: string) => {
    await chatInputRef.value?.replaceDraftMessageAndSend(text, { focus: true });
  };
  await streaming.beginEditMessage(message, setDraftAndSend);
};

const cancelEditing = async () => {
  const clearDraft = async () => {
    await chatInputRef.value?.setDraftMessage('', { focus: true });
  };
  await streaming.cancelEditing(clearDraft);
};

const handleComposeStarter = async (text: string) => {
  dismissWelcome();
  await chatInputRef.value?.setDraftMessage(text, {
    focus: true,
    select: true,
  });
  scrollToBottom();
};

useChatViewLifecycle({
  configStore,
  refreshThreads,
  loadToolSources,
  electronAPI,
  handleAwaiterPush,
  handleExternalThreadsUpdated: () =>
    threadSession.handleExternalThreadsUpdated(() => isStreamingActive.value),
  handleExternalWorkspacesUpdated: async () => {
    await loadWorkspaces(true);
    await refreshThreads();
  },
  handleExternalThreadMessagesUpdated: payload =>
    threadSession.handleExternalThreadMessagesUpdated(payload, () => isStreamingActive.value),
});
</script>

<style scoped src="./chat_view.css"></style>
