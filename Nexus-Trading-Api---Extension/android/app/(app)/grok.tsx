/**
 * Grok AI Screen - Token analysis and chat
 * Matches extension's Grok AI behavior:
 * - Tracks current token address to prevent duplicate analysis
 * - Clears conversation history when token changes
 * - Auto-analyzes token when opened with a token loaded
 * - Includes token data with each message
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  ActivityIndicator,
} from 'react-native';
import { router } from 'expo-router';
import { api } from '@/services/api';
import { useGrokStore } from '@/store/grokStore';
import { colors, spacing, radius, fontSizes, shadows } from '@/constants/theme';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Format market cap for display
const formatMarketCap = (mcap: number | undefined): string => {
  if (!mcap || mcap === 0) return 'N/A';
  if (mcap >= 1e9) return `$${(mcap / 1e9).toFixed(2)}B`;
  if (mcap >= 1e6) return `$${(mcap / 1e6).toFixed(2)}M`;
  if (mcap >= 1e3) return `$${(mcap / 1e3).toFixed(2)}K`;
  return `$${mcap.toFixed(0)}`;
};

export default function GrokScreen() {
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [hasAutoAnalyzed, setHasAutoAnalyzed] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);

  const {
    isConfigured,
    setConfigured,
    conversationHistory,
    currentTokenData,
    currentTokenAddress,
    addMessage,
    clearHistory,
    setLoading: setGrokLoading,
  } = useGrokStore();

  // Local state for UI
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(conversationHistory);

  // Sync local messages with store
  useEffect(() => {
    setChatMessages(conversationHistory);
  }, [conversationHistory]);

  useEffect(() => {
    loadStatus();
  }, []);

  // Auto-analyze when configured and token data is available
  useEffect(() => {
    if (isConfigured && currentTokenData && !hasAutoAnalyzed && conversationHistory.length === 0) {
      // New token loaded, auto-analyze
      setHasAutoAnalyzed(true);
      autoAnalyzeToken();
    }
  }, [isConfigured, currentTokenData, hasAutoAnalyzed, conversationHistory.length]);

  // Reset auto-analyze flag when token changes
  useEffect(() => {
    setHasAutoAnalyzed(false);
  }, [currentTokenAddress]);

  const loadStatus = async () => {
    try {
      setIsLoading(true);
      const status = await api.getGrokStatus();
      setConfigured(status.configured);
    } catch (err) {
      console.error('Failed to load Grok status:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // Build token data for Grok (matching extension's buildTokenDataForGrok)
  // currentTokenData already has the full structure from grokStore
  const buildTokenDataForGrok = () => {
    if (!currentTokenData) return undefined;
    // Return the full pair data as-is since it already matches backend expectations
    return currentTokenData;
  };

  // Auto-analyze token (matching extension's autoAnalyzeToken)
  const autoAnalyzeToken = async () => {
    if (!currentTokenData || isSending) return;

    const tokenData = buildTokenDataForGrok();
    if (!tokenData) return;

    const tokenSymbol = currentTokenData.baseToken?.symbol || '???';
    const tokenName = currentTokenData.baseToken?.name || 'Unknown Token';

    try {
      setIsSending(true);

      // Add system message showing we're analyzing
      const systemMessage: ChatMessage = {
        role: 'assistant',
        content: `Analyzing ${tokenSymbol} (${tokenName})...`,
      };
      addMessage(systemMessage);

      const response = await api.analyzeToken(tokenData);

      if (response.success && response.message) {
        // Replace the loading message with the actual response
        clearHistory();
        addMessage({
          role: 'assistant',
          content: response.message,
        });
      }
    } catch (err: any) {
      console.error('Auto-analyze failed:', err);
      // Replace loading message with error
      clearHistory();
      addMessage({
        role: 'assistant',
        content: `Failed to analyze token: ${err.message || 'Unknown error'}`,
      });
    } finally {
      setIsSending(false);
      setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  const handleSaveApiKey = async () => {
    if (!apiKey.trim()) {
      setError('API key is required');
      return;
    }

    if (!apiKey.startsWith('xai-')) {
      setError('Invalid API key format. Grok API keys start with "xai-"');
      return;
    }

    try {
      setIsSaving(true);
      setError('');
      await api.saveGrokApiKey(apiKey);
      setSuccess('API key saved successfully!');
      setConfigured(true);
      setShowApiKeyInput(false);
      setApiKey('');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err: any) {
      setError(err.message || 'Failed to save API key');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveApiKey = async () => {
    try {
      setIsLoading(true);
      await api.removeGrokApiKey();
      setConfigured(false);
      clearHistory();
      setSuccess('API key removed');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err: any) {
      setError(err.message || 'Failed to remove API key');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendMessage = async () => {
    if (!message.trim() || isSending) return;

    const userMessage = message.trim();
    setMessage('');

    // Add user message to conversation
    const userChatMessage: ChatMessage = { role: 'user', content: userMessage };
    addMessage(userChatMessage);

    try {
      setIsSending(true);

      // Include token data with every message (like extension does)
      const tokenData = buildTokenDataForGrok();

      const response = await api.chatWithGrok(
        userMessage,
        tokenData,
        conversationHistory.map((m) => ({ role: m.role, content: m.content }))
      );

      if (response.success) {
        addMessage({ role: 'assistant', content: response.message });
      } else {
        throw new Error('Failed to get response');
      }
    } catch (err: any) {
      addMessage({
        role: 'assistant',
        content: `Error: ${err.message || 'Failed to send message'}`,
      });
    } finally {
      setIsSending(false);
      setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  const handleClearChat = () => {
    clearHistory();
    setHasAutoAnalyzed(false);
  };

  if (isLoading) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backIcon}>←</Text>
          </TouchableOpacity>
          <Text style={styles.title}>GROK AI</Text>
          <View style={styles.placeholder} />
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.title}>GROK AI</Text>
        {isConfigured && chatMessages.length > 0 ? (
          <TouchableOpacity style={styles.clearBtn} onPress={handleClearChat}>
            <Text style={styles.clearBtnText}>CLEAR</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.placeholder} />
        )}
      </View>

      {/* Token Info Banner */}
      {currentTokenData && (
        <View style={styles.tokenBanner}>
          <View style={styles.tokenBannerLeft}>
            <Text style={styles.tokenSymbol}>{currentTokenData.baseToken?.symbol}</Text>
            <Text style={styles.tokenName}>{currentTokenData.baseToken?.name}</Text>
          </View>
          <View style={styles.tokenBannerRight}>
            <Text style={styles.tokenMcap}>MC {formatMarketCap(currentTokenData.marketCap)}</Text>
            <Text style={styles.tokenChain}>{currentTokenData.chainId.toUpperCase()}</Text>
          </View>
        </View>
      )}

      {!isConfigured ? (
        // API Key Setup
        <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
          <View style={styles.setupCard}>
            <Text style={styles.robotIcon}>🤖</Text>
            <Text style={styles.setupTitle}>Configure Grok AI</Text>
            <Text style={styles.setupDesc}>
              Enter your Grok API key to enable AI-powered token analysis. Get your key at{' '}
              <Text style={styles.link}>console.x.ai</Text>
            </Text>

            {!showApiKeyInput ? (
              <TouchableOpacity style={styles.configureBtn} onPress={() => setShowApiKeyInput(true)}>
                <Text style={styles.configureBtnText}>CONFIGURE API KEY</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.apiKeyForm}>
                <TextInput
                  style={styles.apiKeyInput}
                  value={apiKey}
                  onChangeText={setApiKey}
                  placeholder="xai-..."
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                />
                <View style={styles.formActions}>
                  <TouchableOpacity
                    style={styles.cancelBtn}
                    onPress={() => {
                      setShowApiKeyInput(false);
                      setApiKey('');
                      setError('');
                    }}
                  >
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]}
                    onPress={handleSaveApiKey}
                    disabled={isSaving}
                  >
                    <Text style={styles.saveBtnText}>{isSaving ? 'Saving...' : 'Save'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {error ? <Text style={styles.error}>{error}</Text> : null}
            {success ? <Text style={styles.success}>{success}</Text> : null}
          </View>

          <View style={styles.infoCard}>
            <Text style={styles.infoTitle}>What can Grok do?</Text>
            <View style={styles.infoList}>
              <Text style={styles.infoItem}>📊 Analyze token metrics and trends</Text>
              <Text style={styles.infoItem}>🐦 Check X/Twitter buzz and sentiment</Text>
              <Text style={styles.infoItem}>⚠️ Identify potential risks and red flags</Text>
              <Text style={styles.infoItem}>💬 Answer questions about tokens</Text>
            </View>
          </View>
        </ScrollView>
      ) : (
        // Chat Interface
        <>
          <ScrollView
            ref={scrollViewRef}
            style={styles.chatContainer}
            contentContainerStyle={styles.chatContent}
          >
            {chatMessages.length === 0 ? (
              <View style={styles.emptyChat}>
                <Text style={styles.emptyChatIcon}>🤖</Text>
                <Text style={styles.emptyChatText}>
                  {currentTokenData
                    ? `Ask Grok about ${currentTokenData.baseToken?.symbol} or tap analyze to get started.`
                    : 'Load a token on the dashboard, then come back to analyze it with Grok AI.'}
                </Text>
                {currentTokenData && (
                  <TouchableOpacity
                    style={styles.analyzeBtn}
                    onPress={autoAnalyzeToken}
                    disabled={isSending}
                  >
                    <Text style={styles.analyzeBtnText}>
                      {isSending ? 'ANALYZING...' : `ANALYZE ${currentTokenData.baseToken?.symbol}`}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              chatMessages.map((msg, index) => (
                <View
                  key={index}
                  style={[styles.messageContainer, msg.role === 'user' ? styles.userMessage : styles.assistantMessage]}
                >
                  <Text style={[styles.messageText, msg.role === 'user' && styles.userMessageText]}>
                    {msg.content}
                  </Text>
                </View>
              ))
            )}
            {isSending && chatMessages.length > 0 && (
              <View style={[styles.messageContainer, styles.assistantMessage]}>
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            )}
          </ScrollView>

          {/* Input Bar */}
          <View style={styles.inputBar}>
            <TextInput
              style={styles.messageInput}
              value={message}
              onChangeText={setMessage}
              placeholder={currentTokenData ? `Ask about ${currentTokenData.baseToken?.symbol}...` : 'Ask Grok...'}
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={500}
            />
            <TouchableOpacity
              style={[styles.sendBtn, (!message.trim() || isSending) && styles.sendBtnDisabled]}
              onPress={handleSendMessage}
              disabled={!message.trim() || isSending}
            >
              <Text style={styles.sendBtnText}>→</Text>
            </TouchableOpacity>
          </View>

          {/* Settings */}
          <TouchableOpacity style={styles.settingsBtn} onPress={handleRemoveApiKey}>
            <Text style={styles.settingsBtnText}>Remove API Key</Text>
          </TouchableOpacity>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    paddingTop: spacing.xxl + spacing.md,
    backgroundColor: colors.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgPrimary,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  backIcon: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  title: {
    fontSize: 14,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  placeholder: {
    width: 32,
  },
  clearBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  clearBtnText: {
    fontSize: 10,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Token Banner
  tokenBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.accentDim,
    borderBottomWidth: 1,
    borderBottomColor: colors.accent,
  },
  tokenBannerLeft: {
    flex: 1,
  },
  tokenSymbol: {
    fontSize: 14,
    fontWeight: 'bold',
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  tokenName: {
    fontSize: 10,
    color: colors.textMuted,
    marginTop: 2,
  },
  tokenBannerRight: {
    alignItems: 'flex-end',
  },
  tokenMcap: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  tokenChain: {
    fontSize: 9,
    color: colors.textMuted,
    letterSpacing: 1,
    marginTop: 2,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: spacing.lg,
    gap: spacing.lg,
  },
  setupCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
  },
  robotIcon: {
    fontSize: 48,
  },
  setupTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  setupDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  link: {
    color: colors.accent,
  },
  configureBtn: {
    backgroundColor: colors.accent,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
    marginTop: spacing.md,
    ...shadows.accent,
  },
  configureBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.bgVoid,
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  apiKeyForm: {
    width: '100%',
    gap: spacing.md,
  },
  apiKeyInput: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.textPrimary,
    fontSize: 14,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  formActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  cancelBtn: {
    flex: 1,
    padding: spacing.md,
    backgroundColor: colors.bgElevated,
    borderRadius: radius.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  cancelBtnText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  saveBtn: {
    flex: 1,
    padding: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    alignItems: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.5,
  },
  saveBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.bgVoid,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  error: {
    fontSize: 11,
    color: colors.error,
    backgroundColor: colors.errorDim,
    padding: spacing.sm,
    borderRadius: radius.sm,
    textAlign: 'center',
    width: '100%',
  },
  success: {
    fontSize: 11,
    color: colors.success,
    backgroundColor: colors.successDim,
    padding: spacing.sm,
    borderRadius: radius.sm,
    textAlign: 'center',
    width: '100%',
  },
  infoCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  infoTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
    letterSpacing: 1,
    marginBottom: spacing.md,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  infoList: {
    gap: spacing.sm,
  },
  infoItem: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  chatContainer: {
    flex: 1,
  },
  chatContent: {
    padding: spacing.md,
    gap: spacing.md,
  },
  emptyChat: {
    alignItems: 'center',
    paddingVertical: spacing.xxl * 2,
    gap: spacing.md,
  },
  emptyChatIcon: {
    fontSize: 48,
  },
  emptyChatText: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.xl,
  },
  analyzeBtn: {
    backgroundColor: colors.accent,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
    marginTop: spacing.md,
    ...shadows.accent,
  },
  analyzeBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.bgVoid,
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  messageContainer: {
    maxWidth: '85%',
    padding: spacing.md,
    borderRadius: radius.md,
  },
  userMessage: {
    alignSelf: 'flex-end',
    backgroundColor: colors.accent,
  },
  assistantMessage: {
    alignSelf: 'flex-start',
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  messageText: {
    fontSize: 13,
    color: colors.textPrimary,
    lineHeight: 20,
  },
  userMessageText: {
    color: colors.bgVoid,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    padding: spacing.md,
    backgroundColor: colors.bgSecondary,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  messageInput: {
    flex: 1,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.textPrimary,
    fontSize: 14,
    maxHeight: 100,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  sendBtn: {
    width: 44,
    height: 44,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.accent,
  },
  sendBtnDisabled: {
    opacity: 0.5,
  },
  sendBtnText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.bgVoid,
  },
  settingsBtn: {
    padding: spacing.md,
    alignItems: 'center',
    backgroundColor: colors.bgSecondary,
  },
  settingsBtnText: {
    fontSize: 11,
    color: colors.error,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
});
