# Rave's stack: the controller on every address of the container, so Rave
# reaches it on the spam network (no published port). Rave scans fetched mail
# here (/checkv2, RSPAMD_SCAN) and trains it (/learnspam, /learnham), without
# a password, from the private networks Docker hands out only.
bind_socket = "*:11334";
secure_ip = "127.0.0.1";
secure_ip = "::1";
secure_ip = "10.0.0.0/8";
secure_ip = "172.16.0.0/12";
secure_ip = "192.168.0.0/16";
