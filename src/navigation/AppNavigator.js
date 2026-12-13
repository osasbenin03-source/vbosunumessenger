import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import SplashScreen from '../screens/SplashScreen';
import AuthScreen from '../screens/AuthScreen';
import ChatListScreen from '../screens/ChatListScreen';
import ChatScreen from '../screens/ChatScreen';
import ContactsScreen from '../screens/ContactsScreen';
import CallScreen from '../screens/CallScreen';
import StatusScreen from '../screens/StatusScreen';
import SettingsScreen from '../screens/SettingsScreen';
import GroupsScreen from '../screens/GroupsScreen';
import GroupChatScreen from '../screens/GroupChatScreen';
import CallHistoryScreen from '../screens/CallHistoryScreen';
import GroupCallScreen from '../screens/GroupCallScreen';
import { listenChatList } from '../services/messagingService';
import { useLanguage } from '../i18n/LanguageContext';

const Stack = createStackNavigator();
const Tab = createBottomTabNavigator();

function BadgeIcon({ name, color, size, count }) {
  return (
    <View>
      <Ionicons name={name} size={size} color={color} />
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
        </View>
      )}
    </View>
  );
}

// Stack navigator for the Groups tab: GroupsScreen -> GroupChatScreen
function GroupsStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="GroupsList" component={GroupsScreen} />
      <Stack.Screen name="GroupChat" component={GroupChatScreen} />
    </Stack.Navigator>
  );
}

function MainTabs({ user }) {
  const [totalUnread, setTotalUnread] = useState(0);
  const { t } = useLanguage();

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = listenChatList(user.uid, chats => {
      const total = chats.reduce((sum, c) => {
        const count = c.unreadCounts?.[user.uid] || 0;
        return sum + count;
      }, 0);
      setTotalUnread(total);
    });
    return unsub;
  }, [user?.uid]);

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarLabel: route.name === 'Chats' ? t('chats')
          : route.name === 'Status' ? t('status')
          : route.name === 'Groups' ? t('groups')
          : route.name === 'Settings' ? t('settings')
          : route.name,
        tabBarActiveTintColor: '#008751',
        tabBarInactiveTintColor: '#888',
        tabBarStyle: { backgroundColor: '#fff', borderTopColor: '#e8f5ef' },
        tabBarIcon: ({ focused, color, size }) => {
          if (route.name === 'Chats') {
            const icon = focused ? 'chatbubbles' : 'chatbubbles-outline';
            return <BadgeIcon name={icon} color={color} size={size} count={totalUnread} />;
          }
          if (route.name === 'Status') {
            const icon = focused ? 'radio-button-on' : 'radio-button-off';
            return <Ionicons name={icon} size={size} color={color} />;
          }
          if (route.name === 'Groups') {
            const icon = focused ? 'people' : 'people-outline';
            return <Ionicons name={icon} size={size} color={color} />;
          }
          if (route.name === 'Settings') {
            const icon = focused ? 'person' : 'person-outline';
            return <Ionicons name={icon} size={size} color={color} />;
          }
          if (route.name === 'Calls') {
            const icon = focused ? 'call' : 'call-outline';
            return <Ionicons name={icon} size={size} color={color} />;
          }
        },
      })}
    >
      <Tab.Screen name="Chats" component={ChatListScreen} />
      <Tab.Screen name="Status" component={StatusScreen} />
      <Tab.Screen name="Calls" component={CallHistoryScreen} />
      <Tab.Screen name="Groups" component={GroupsStack} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

function MainStack({ user }) {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Main">{() => <MainTabs user={user} />}</Stack.Screen>
      <Stack.Screen name="Chat" component={ChatScreen} />
      <Stack.Screen name="GroupChat" component={GroupChatScreen} />
      <Stack.Screen name="Contacts" component={ContactsScreen} />
      <Stack.Screen name="Call" component={CallScreen} />
      <Stack.Screen name="GroupCall" component={GroupCallScreen} />
      <Stack.Screen name="CallHistory" component={CallHistoryScreen} />
    </Stack.Navigator>
  );
}

export default function AppNavigator({ navigationRef }) {
  const { user, loading } = useAuth();

  if (loading) return <SplashScreen />;

  return (
    <NavigationContainer ref={navigationRef}>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {user ? (
          <Stack.Screen name="App">{() => <MainStack user={user} />}</Stack.Screen>
        ) : (
          <Stack.Screen name="Auth" component={AuthScreen} />
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: -4,
    right: -8,
    backgroundColor: '#008751',
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
});
