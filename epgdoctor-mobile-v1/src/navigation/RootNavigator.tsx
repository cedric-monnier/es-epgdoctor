import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../auth/AuthContext';
import LoginScreen from '../screens/LoginScreen';
import ChannelListScreen from '../screens/ChannelListScreen';
import ChannelDetailScreen from '../screens/ChannelDetailScreen';
import type { Source } from '../api/types';

export type RootStackParamList = {
  Login: undefined;
  ChannelList: undefined;
  ChannelDetail: { source: Source };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function RootNavigator() {
  const { isLoading, isAuthenticated } = useAuth();

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#00114A" />
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: '#00114A' }, headerTintColor: '#fff', headerTitleStyle: { fontWeight: '600' } }}>
        {isAuthenticated ? (
          <>
            <Stack.Screen name="ChannelList" component={ChannelListScreen} options={{ title: 'EPG Doctor' }} />
            <Stack.Screen name="ChannelDetail" component={ChannelDetailScreen} options={{ headerShown: false }} />
          </>
        ) : (
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
