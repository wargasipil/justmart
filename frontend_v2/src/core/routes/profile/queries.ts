import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AvatarVariant } from "@gen/user_iface/v1/users_pb";

import { authClient, userClient } from "../../lib/clients";
import { REFRESH_KEY } from "../../lib/transport";
import { makeImageRenditions } from "../productDetail/imageRenditions";

// Profil saya's server state: the caller's picture, password and signed-in
// devices (the presented refresh token marks this device).

export const profKeys = {
  avatar: (version: number) => ["profile", "avatar", version] as const,
  sessions: ["profile", "sessions"] as const,
};

const myRefreshToken = () => localStorage.getItem(REFRESH_KEY) ?? "";

// useMyAvatar: the THUMB picture as a data URL; version 0 = no picture, no
// request.
export function useMyAvatar(version: number) {
  return useQuery({
    queryKey: profKeys.avatar(version),
    queryFn: async () => {
      const res = await userClient.getAvatar({ userId: "", variant: AvatarVariant.THUMB });
      if (!res.imageData || res.imageData.length === 0) return "";
      let binary = "";
      for (let i = 0; i < res.imageData.length; i += 0x8000) {
        binary += String.fromCharCode(...res.imageData.subarray(i, i + 0x8000));
      }
      return `data:${res.contentType};base64,${btoa(binary)}`;
    },
    enabled: version > 0,
    staleTime: Infinity,
    meta: { silentError: true },
  });
}

// The upload takes the raw file and makes both renditions itself (the
// two-rendition rule), so no caller can forget the thumbnail.
export function useUploadAvatar() {
  return useMutation({
    mutationFn: async (file: File) => {
      const r = await makeImageRenditions(file);
      return userClient.uploadAvatar({ imageData: r.original, thumbData: r.thumb, contentType: r.contentType });
    },
    meta: { silentError: true },
  });
}

export function useDeleteAvatar() {
  return useMutation({ mutationFn: () => userClient.deleteAvatar({}) });
}

// Own password: the current one is required (ChangePassword's self rule).
export function useChangeMyPassword() {
  return useMutation({
    // This device's refresh token keeps THIS session signed in; every other
    // session of the account ends (card BF2).
    mutationFn: (v: { userId: string; oldPassword: string; newPassword: string }) =>
      userClient.changePassword({ ...v, refreshToken: localStorage.getItem(REFRESH_KEY) ?? "" }),
    meta: { silentError: true },
  });
}

export function useMySessions() {
  return useQuery({
    queryKey: profKeys.sessions,
    queryFn: () => authClient.getMySessions({ refreshToken: myRefreshToken() }),
  });
}

export function useLogoutOthers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authClient.logoutOtherSessions({ refreshToken: myRefreshToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: profKeys.sessions }),
  });
}
