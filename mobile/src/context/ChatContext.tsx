import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import {
  createGroup as createGroupApi,
  createMessage,
  createMessageWithAttachment,
  fetchGroups,
  fetchLatestMessages,
  fetchParticipants,
} from '@/src/api/messages'
import { startChatMessageEvents } from '@/src/realtime/chatSse'
import { useAuth } from '@/src/context/AuthContext'
import { useTenant } from '@/src/context/TenantContext'
import { useTenantSessionReady } from '@/src/hooks/useTenantSessionReady'
import { useTenantSessionKey } from '@/src/hooks/useTenantSessionKey'
import type { ChatAttachment, ChatConversation, ChatParticipant } from '@/src/types/chat'
import { buildConversations, extractMentionParticipants, onlyMongoIds, participantFromRow, isMongoIdString } from '@/src/utils/chat'

type ChatContextValue = {
  conversations: ChatConversation[]
  participants: ChatParticipant[]
  unreadCount: number
  loading: boolean
  error: string
  refresh: () => Promise<void>
  getConversation: (id: string) => ChatConversation | undefined
  markRead: (id: string) => void
  sendMessage: (chatId: string, text: string) => Promise<void>
  sendAttachment: (chatId: string, file: { uri: string; name: string; mimeType?: string }) => Promise<void>
  createGroup: (input: { name: string; dept: string; memberIds: string[] }) => Promise<ChatConversation>
}

const ChatContext = createContext<ChatContextValue | null>(null)

function buildMessagePayload(
  chat: ChatConversation,
  userDept: string | undefined,
  myAuthId: string,
  text: string,
  participants: ChatParticipant[],
) {
  const mentioned = extractMentionParticipants(text, participants)
  const mentionedIds = mentioned.map((p) => p.id).filter(Boolean)
  const chatRecipientIds: string[] =
    chat.type === 'direct'
      ? [chat.otherId].filter((id): id is string => Boolean(id))
      : (chat.members || []).filter((id) => String(id) !== String(myAuthId))
  const recipientIdsCombined = Array.from(new Set([...chatRecipientIds, ...mentionedIds]))
  const recipientIds = onlyMongoIds(recipientIdsCombined)
  const mentionedUserIds = onlyMongoIds(mentionedIds)
  const groupId =
    chat.groupId && isMongoIdString(String(chat.groupId)) ? String(chat.groupId).trim() : undefined

  return {
    type: chat.type === 'direct' ? ('dm' as const) : ('group' as const),
    room: chat.room || chat.name || 'All Departments',
    text: text.trim(),
    department: chat.dept || userDept || '',
    ...(groupId ? { groupId } : {}),
    recipientIds,
    recipientNames: chat.type === 'direct' ? [chat.name].filter(Boolean) : [],
    mentionedUserIds,
    mentionedNames: mentioned.map((p) => p.name).filter(Boolean),
  }
}

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth()
  const { companyCode } = useTenant()
  const sessionReady = useTenantSessionReady()
  const tenantSessionKey = useTenantSessionKey()
  const myAuthId = String(user?.id || '')
  const [participants, setParticipants] = useState<ChatParticipant[]>([])
  const [conversations, setConversations] = useState<ChatConversation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!token || !myAuthId || !sessionReady) {
      setLoading(false)
      return
    }
    setError('')
    try {
      const [messagesRaw, participantsRaw, groupsRaw] = await Promise.all([
        fetchLatestMessages(token, 'all', 100),
        fetchParticipants(token),
        fetchGroups(token),
      ])
      const roster = participantsRaw.map(participantFromRow)
      setParticipants(roster)
      setConversations(buildConversations(messagesRaw, roster, myAuthId, [], groupsRaw))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chat')
    } finally {
      setLoading(false)
    }
  }, [token, myAuthId, sessionReady])

  useEffect(() => {
    setParticipants([])
    setConversations([])
    setError('')
    setLoading(true)
  }, [tenantSessionKey])

  useEffect(() => {
    if (!token) {
      setParticipants([])
      setConversations([])
      setError('')
      setLoading(true)
    }
  }, [token])

  useEffect(() => {
    if (!token || !sessionReady) return undefined
    setLoading(true)
    void refresh()
    // SSE carries live messages; HTTP poll is a slow safety net only while foregrounded.
    const CHAT_POLL_MS = 60_000
    let interval: ReturnType<typeof setInterval> | null = null
    const appActiveRef = { current: AppState.currentState === 'active' }
    const startPoll = () => {
      if (interval) return
      interval = setInterval(() => {
        if (!appActiveRef.current) return
        refresh().catch(() => undefined)
      }, CHAT_POLL_MS)
    }
    const stopPoll = () => {
      if (interval) {
        clearInterval(interval)
        interval = null
      }
    }
    if (appActiveRef.current) startPoll()
    const onAppState = (state: AppStateStatus) => {
      appActiveRef.current = state === 'active'
      if (state === 'active') {
        startPoll()
        refresh().catch(() => undefined)
      } else {
        stopPoll()
      }
    }
    const sub = AppState.addEventListener('change', onAppState)
    return () => {
      stopPoll()
      sub.remove()
    }
  }, [token, sessionReady, companyCode, refresh])

  useEffect(() => {
    if (token && !sessionReady) setLoading(false)
  }, [token, sessionReady])

  useEffect(() => {
    if (!token || !myAuthId || !sessionReady) return undefined
    let debounce: ReturnType<typeof setTimeout> | null = null
    const scheduleRefresh = () => {
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(() => {
        debounce = null
        refresh().catch(() => undefined)
      }, 400)
    }
    const stop = startChatMessageEvents(token, companyCode, scheduleRefresh)
    return () => {
      if (debounce) clearTimeout(debounce)
      stop()
    }
  }, [token, myAuthId, sessionReady, companyCode, refresh])

  const getConversation = useCallback(
    (id: string) => conversations.find((c) => c.id === id),
    [conversations],
  )

  const markRead = useCallback((id: string) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unread: 0 } : c)))
  }, [])

  const sendMessage = useCallback(
    async (chatId: string, text: string) => {
      if (!token || !text.trim()) return
      const chat = conversations.find((c) => c.id === chatId)
      if (!chat) {
        throw new Error('Conversation not loaded. Pull to refresh on Chat, then try again.')
      }

      const optimisticId = `local-${Date.now()}`
      const optimistic = {
        id: optimisticId,
        from: myAuthId,
        text: text.trim(),
        time: new Date().toISOString(),
        isMine: true,
      }

      setConversations((prev) =>
        prev.map((c) =>
          c.id === chatId ? { ...c, messages: [...c.messages, optimistic], unread: 0 } : c,
        ),
      )

      try {
        const saved = await createMessage(
          token,
          buildMessagePayload(chat, user?.department, myAuthId, text, participants),
        )
        const savedId = String(saved.message?._id || '')
        const savedTime = String(saved.message?.createdAt || optimistic.time)
        if (savedId) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === chatId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === optimisticId ? { ...m, id: savedId, time: savedTime } : m,
                    ),
                  }
                : c,
            ),
          )
          void refresh().catch(() => undefined)
        } else {
          void refresh().catch(() => undefined)
        }
      } catch (err) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === chatId
              ? { ...c, messages: c.messages.filter((m) => m.id !== optimisticId) }
              : c,
          ),
        )
        throw err instanceof Error ? err : new Error('Message could not be sent')
      }
    },
    [token, conversations, myAuthId, participants, user?.department],
  )

  const sendAttachment = useCallback(
    async (chatId: string, file: { uri: string; name: string; mimeType?: string }) => {
      if (!token) return
      const chat = conversations.find((c) => c.id === chatId)
      if (!chat) {
        throw new Error('Conversation not loaded. Pull to refresh on Chat, then try again.')
      }

      const optimisticId = `local-${Date.now()}`
      const optimisticAttachment: ChatAttachment = {
        fileName: file.name,
        originalName: file.name,
        mimeType: file.mimeType,
        kind: file.mimeType?.startsWith('image/') ? 'image' : 'file',
      }
      const optimistic = {
        id: optimisticId,
        from: myAuthId,
        text: '',
        time: new Date().toISOString(),
        isMine: true,
        attachments: [optimisticAttachment],
      }

      setConversations((prev) =>
        prev.map((c) =>
          c.id === chatId ? { ...c, messages: [...c.messages, optimistic], unread: 0 } : c,
        ),
      )

      const payload = buildMessagePayload(chat, user?.department, myAuthId, '', participants)
      const formData = new FormData()
      formData.append('file', {
        uri: file.uri,
        name: file.name,
        type: file.mimeType || 'application/octet-stream',
      } as unknown as Blob)
      formData.append('type', payload.type)
      formData.append('room', payload.room || '')
      formData.append('department', payload.department || '')
      if (payload.groupId) formData.append('groupId', payload.groupId)
      if (payload.recipientIds?.length) {
        formData.append('recipientIds', JSON.stringify(payload.recipientIds))
      }
      if (payload.recipientNames?.length) {
        formData.append('recipientNames', JSON.stringify(payload.recipientNames))
      }
      if (payload.mentionedUserIds?.length) {
        formData.append('mentionedUserIds', JSON.stringify(payload.mentionedUserIds))
      }
      if (payload.mentionedNames?.length) {
        formData.append('mentionedNames', JSON.stringify(payload.mentionedNames))
      }

      try {
        const saved = await createMessageWithAttachment(token, formData)
        const savedId = String(saved.message?._id || '')
        const savedTime = String(saved.message?.createdAt || optimistic.time)
        const savedAttachments = saved.message?.attachments
        if (savedId) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === chatId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === optimisticId
                        ? {
                            ...m,
                            id: savedId,
                            time: savedTime,
                            attachments: savedAttachments || m.attachments,
                          }
                        : m,
                    ),
                  }
                : c,
            ),
          )
          void refresh().catch(() => undefined)
        } else {
          void refresh().catch(() => undefined)
        }
      } catch (err) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === chatId
              ? { ...c, messages: c.messages.filter((m) => m.id !== optimisticId) }
              : c,
          ),
        )
        throw err instanceof Error ? err : new Error('Attachment could not be sent')
      }
    },
    [token, conversations, myAuthId, participants, user?.department],
  )

  const createGroup = useCallback(
    async (input: { name: string; dept: string; memberIds: string[] }) => {
      if (!token) throw new Error('Not signed in')
      const memberIds = Array.from(new Set([myAuthId, ...input.memberIds].filter(Boolean)))
      const saved = await createGroupApi(token, {
        name: input.name.trim(),
        department: input.dept.trim() || user?.department || 'All',
        memberIds,
      })
      const group = saved.group
      if (!group?._id) throw new Error('Group could not be created')

      const conversation: ChatConversation = {
        id: `g:${group._id}`,
        groupId: String(group._id),
        room: group.room,
        type: 'group',
        name: group.name || input.name.trim(),
        dept: group.department || input.dept,
        members: (group.memberIds || memberIds).map(String),
        unread: 0,
        muted: false,
        messages: [],
      }
      setConversations((prev) => [conversation, ...prev.filter((c) => c.id !== conversation.id)])
      return conversation
    },
    [token, myAuthId, user?.department],
  )

  const unreadCount = useMemo(
    () => conversations.reduce((sum, c) => sum + Number(c.unread || 0), 0),
    [conversations],
  )

  const value = useMemo(
    () => ({
      conversations,
      participants,
      unreadCount,
      loading,
      error,
      refresh,
      getConversation,
      markRead,
      sendMessage,
      sendAttachment,
      createGroup,
    }),
    [
      conversations,
      participants,
      unreadCount,
      loading,
      error,
      refresh,
      getConversation,
      markRead,
      sendMessage,
      sendAttachment,
      createGroup,
    ],
  )

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

export function useChat() {
  const ctx = useContext(ChatContext)
  if (!ctx) throw new Error('useChat must be used within ChatProvider')
  return ctx
}
