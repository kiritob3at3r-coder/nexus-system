/**
 * Entry Screen
 * Shows animated splash screen while initializing auth state
 */

import React, { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import SplashScreen from '@/components/SplashScreen';

export default function Index() {
  const { initialize, isInitialized, isAuthenticated, isLoading } = useAuthStore();
  const [showSplash, setShowSplash] = useState(true);
  const [readyToNavigate, setReadyToNavigate] = useState(false);

  useEffect(() => {
    initialize();
  }, []);

  // Track when auth is ready
  useEffect(() => {
    if (isInitialized && !isLoading) {
      setReadyToNavigate(true);
    }
  }, [isInitialized, isLoading]);

  // Handle splash screen completion
  const handleSplashComplete = () => {
    setShowSplash(false);
  };

  // Navigate after splash is hidden and auth is ready
  useEffect(() => {
    if (!showSplash && readyToNavigate) {
      if (isAuthenticated) {
        router.replace('/(app)/dashboard');
      } else {
        router.replace('/(auth)/login');
      }
    }
  }, [showSplash, readyToNavigate, isAuthenticated]);

  // Show animated splash screen
  if (showSplash) {
    return <SplashScreen onAnimationComplete={handleSplashComplete} />;
  }

  // Brief moment while navigating (shouldn't be visible)
  return null;
}
