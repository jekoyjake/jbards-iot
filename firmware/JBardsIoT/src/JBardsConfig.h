/*
 * JBards IoT server settings — set once by whoever runs the JBards IoT platform.
 * End users never edit this file: their sketch only needs App ID, App Key and WiFi.
 *
 * JB_SERVER_URL  the Supabase project URL
 * JB_PUBLIC_KEY  the project's publishable key. It is public by design:
 *                Row Level Security, the App Key and board tokens protect the data.
 */
#pragma once

#ifndef JB_SERVER_URL
#define JB_SERVER_URL "https://zugvkbauoxvyqzbecmlt.supabase.co"
#endif
#ifndef JB_PUBLIC_KEY
#define JB_PUBLIC_KEY "sb_publishable_D4sRyK7EwBfFhiV5xfsTaQ_YrRESLCH"
#endif
