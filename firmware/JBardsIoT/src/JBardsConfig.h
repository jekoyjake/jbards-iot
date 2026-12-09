/*
 * JBards IoT server settings — set once by whoever runs the JBards IoT platform.
 * End users never edit this file: their sketch only needs App ID, App Key and WiFi.
 *
 * JB_SERVER_URL  the JBards IoT API address
 * JB_PUBLIC_KEY  leave empty: the JBards IoT API adds it on the server side
 */
#pragma once

#ifndef JB_SERVER_URL
#define JB_SERVER_URL "https://iot.jbards-it.xyz/api"
#endif
#ifndef JB_PUBLIC_KEY
#define JB_PUBLIC_KEY ""
#endif
