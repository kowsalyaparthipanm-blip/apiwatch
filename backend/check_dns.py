
import socket
import ipaddress

host = input("Enter API hostname: ").strip()

try:
    results = socket.getaddrinfo(
        host, 443, proto=socket.IPPROTO_TCP
    )

    for item in results:
        ip = ipaddress.ip_address(item[4][0])

        print("\nIP:", ip)
        print("Global:", ip.is_global)
        print("Private:", ip.is_private)
        print("Link Local:", ip.is_link_local)
        print("Reserved:", ip.is_reserved)
        print("Multicast:", ip.is_multicast)

except Exception as e:
    print("Error:", e)
