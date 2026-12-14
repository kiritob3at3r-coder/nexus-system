/**
 * Animated Splash Screen
 * Features AI humanoid background with animated NEXUS branding
 */

import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Easing,
  Dimensions,
  Platform,
  ImageBackground,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as NativeSplashScreen from 'expo-splash-screen';
import { colors } from '@/constants/theme';

// Import the AI humanoid background image
// Using relative path from src/components/ to assets/images/
const aiHumanoidImage = require('../../assets/images/ai-humanoid.jpg');

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

// Animated Pulse Ring
const PulseRing = ({ delay = 0, size = 120 }: { delay?: number; size?: number }) => {
  const scaleAnim = useRef(new Animated.Value(0.3)).current;
  const opacityAnim = useRef(new Animated.Value(0.8)).current;

  useEffect(() => {
    const animate = () => {
      scaleAnim.setValue(0.3);
      opacityAnim.setValue(0.8);

      Animated.parallel([
        Animated.timing(scaleAnim, {
          toValue: 1.5,
          duration: 2500,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: 2500,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start(() => animate());
    };

    const timeout = setTimeout(animate, delay);
    return () => clearTimeout(timeout);
  }, [delay]);

  return (
    <Animated.View
      style={[
        styles.pulseRing,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          transform: [{ scale: scaleAnim }],
          opacity: opacityAnim,
        },
      ]}
    />
  );
};

// Floating Particle
const FloatingParticle = ({ delay = 0, startX = 0, startY = 0 }: { delay?: number; startX?: number; startY?: number }) => {
  const translateY = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animate = () => {
      translateY.setValue(0);
      opacity.setValue(0);

      Animated.sequence([
        Animated.delay(delay),
        Animated.parallel([
          Animated.timing(translateY, {
            toValue: -100,
            duration: 3000,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.timing(opacity, {
              toValue: 1,
              duration: 500,
              useNativeDriver: true,
            }),
            Animated.delay(1500),
            Animated.timing(opacity, {
              toValue: 0,
              duration: 1000,
              useNativeDriver: true,
            }),
          ]),
        ]),
      ]).start(() => animate());
    };

    animate();
  }, [delay]);

  return (
    <Animated.View
      style={[
        styles.particle,
        {
          left: startX,
          top: startY,
          transform: [{ translateY }],
          opacity,
        },
      ]}
    />
  );
};

interface SplashScreenProps {
  onAnimationComplete?: () => void;
}

export default function SplashScreen({ onAnimationComplete }: SplashScreenProps) {
  // Logo rotation animation
  const logoRotation = useRef(new Animated.Value(0)).current;
  // Logo scale animation (pulse effect)
  const logoScale = useRef(new Animated.Value(1)).current;
  // Text fade in
  const textOpacity = useRef(new Animated.Value(0)).current;
  // Tagline fade in
  const taglineOpacity = useRef(new Animated.Value(0)).current;
  // Loading dots
  const loadingOpacity = useRef(new Animated.Value(0)).current;
  // Overall fade out
  const fadeOut = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Hide the native splash screen now that our animated one is showing
    NativeSplashScreen.hideAsync();

    // Start logo rotation
    Animated.loop(
      Animated.timing(logoRotation, {
        toValue: 1,
        duration: 8000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();

    // Logo pulse effect
    Animated.loop(
      Animated.sequence([
        Animated.timing(logoScale, {
          toValue: 1.1,
          duration: 1500,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(logoScale, {
          toValue: 1,
          duration: 1500,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    ).start();

    // Sequence the text animations
    Animated.sequence([
      // Wait a bit
      Animated.delay(300),
      // Fade in NEXUS text
      Animated.timing(textOpacity, {
        toValue: 1,
        duration: 800,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      // Fade in tagline
      Animated.timing(taglineOpacity, {
        toValue: 1,
        duration: 600,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      // Fade in loading
      Animated.timing(loadingOpacity, {
        toValue: 1,
        duration: 400,
        useNativeDriver: true,
      }),
    ]).start();

    // Callback after animation sequence
    const timer = setTimeout(() => {
      if (onAnimationComplete) {
        // Fade out before completing
        Animated.timing(fadeOut, {
          toValue: 0,
          duration: 500,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }).start(() => {
          onAnimationComplete();
        });
      }
    }, 3500);

    return () => clearTimeout(timer);
  }, [onAnimationComplete]);

  const logoRotateInterpolate = logoRotation.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Animated.View style={[styles.container, { opacity: fadeOut }]}>
      {/* AI Humanoid background image */}
      <ImageBackground
        source={aiHumanoidImage}
        style={styles.backgroundImage}
        resizeMode="cover"
      >
        {/* Dark overlay gradient for better text readability */}
        <LinearGradient
          colors={['rgba(3, 5, 8, 0.7)', 'rgba(5, 10, 18, 0.85)', 'rgba(3, 5, 8, 0.9)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.backgroundGradient}
        >

          {/* Floating particles */}
          <View style={styles.particlesContainer}>
            <FloatingParticle delay={0} startX={SCREEN_WIDTH * 0.2} startY={SCREEN_HEIGHT * 0.6} />
            <FloatingParticle delay={500} startX={SCREEN_WIDTH * 0.7} startY={SCREEN_HEIGHT * 0.7} />
            <FloatingParticle delay={1000} startX={SCREEN_WIDTH * 0.4} startY={SCREEN_HEIGHT * 0.8} />
            <FloatingParticle delay={1500} startX={SCREEN_WIDTH * 0.6} startY={SCREEN_HEIGHT * 0.5} />
            <FloatingParticle delay={2000} startX={SCREEN_WIDTH * 0.3} startY={SCREEN_HEIGHT * 0.4} />
          </View>

          {/* Main content */}
          <View style={styles.content}>
            {/* Pulse rings behind logo */}
            <View style={styles.pulseContainer}>
              <PulseRing delay={0} size={150} />
              <PulseRing delay={600} size={150} />
              <PulseRing delay={1200} size={150} />

              {/* Animated logo */}
              <Animated.View
                style={[
                  styles.logoContainer,
                  {
                    transform: [
                      { rotate: logoRotateInterpolate },
                      { scale: logoScale },
                    ],
                  },
                ]}
              >
                <LinearGradient
                  colors={['#00e5ff', '#ff00aa']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.logoGradient}
                />
                <View style={styles.logoInner} />
              </Animated.View>
            </View>

            {/* NEXUS text */}
            <Animated.Text style={[styles.title, { opacity: textOpacity }]}>
              NEXUS
            </Animated.Text>

            {/* Tagline */}
            <Animated.Text style={[styles.tagline, { opacity: taglineOpacity }]}>
              QUANTUM TRADING INTERFACE
            </Animated.Text>

            {/* Loading indicator */}
            <Animated.View style={[styles.loadingContainer, { opacity: loadingOpacity }]}>
              <View style={styles.loadingBar}>
                <Animated.View style={styles.loadingProgress} />
              </View>
              <Text style={styles.loadingText}>INITIALIZING</Text>
            </Animated.View>
          </View>

          {/* Bottom branding */}
          <View style={styles.footer}>
            <Text style={styles.footerText}>POWERED BY GROK AI</Text>
          </View>
        </LinearGradient>
      </ImageBackground>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  backgroundImage: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  backgroundGradient: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  particlesContainer: {
    ...StyleSheet.absoluteFillObject,
  },
  particle: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 6,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
  },
  pulseContainer: {
    width: 150,
    height: 150,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 30,
  },
  pulseRing: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: colors.accent,
  },
  logoContainer: {
    width: 80,
    height: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoGradient: {
    position: 'absolute',
    width: 80,
    height: 80,
    borderRadius: 12,
  },
  logoInner: {
    width: 64,
    height: 64,
    backgroundColor: colors.bgVoid,
    borderRadius: 8,
  },
  title: {
    fontSize: 48,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 12,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    textShadowColor: 'rgba(0, 229, 255, 0.6)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 30,
    marginBottom: 12,
  },
  tagline: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.6)',
    letterSpacing: 4,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    marginBottom: 60,
  },
  loadingContainer: {
    alignItems: 'center',
    gap: 12,
  },
  loadingBar: {
    width: 200,
    height: 2,
    backgroundColor: 'rgba(0, 229, 255, 0.2)',
    borderRadius: 1,
    overflow: 'hidden',
  },
  loadingProgress: {
    width: '60%',
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: 1,
  },
  loadingText: {
    fontSize: 10,
    color: colors.accent,
    letterSpacing: 3,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  footer: {
    position: 'absolute',
    bottom: 50,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 9,
    color: 'rgba(255, 255, 255, 0.3)',
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
});
