use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use url::Url;

pub fn is_private_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    if a == 0 || a == 10 || a == 127 {
        return true;
    }
    if a == 169 && b == 254 {
        return true; // Link-local & cloud metadata (169.254.169.254)
    }
    if a == 172 && (16..=31).contains(&b) {
        return true;
    }
    if a == 192 && b == 168 {
        return true;
    }
    if a == 100 && (64..=127).contains(&b) {
        return true; // CGNAT
    }
    false
}

pub fn is_private_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() {
        return true;
    }
    if let Some(mapped) = ip.to_ipv4_mapped() {
        return is_private_ipv4(mapped);
    }
    let segments = ip.segments();
    let first = segments[0];
    // Link-local fe80::/10
    if (first & 0xffc0) == 0xfe80 {
        return true;
    }
    // Unique local fc00::/7
    if (first & 0xfe00) == 0xfc00 {
        return true;
    }
    false
}

pub fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_ipv4(v4),
        IpAddr::V6(v6) => is_private_ipv6(v6),
    }
}

/// Pure SSRF validation for user-supplied `#URL` context fetches.
/// Requires `https:`, rejects embedded credentials, and blocks loopback,
/// link-local, metadata, and RFC1918 / ULA private addresses.
pub fn validate_safe_https_url(raw_url: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|_| "Invalid URL format.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Only https:// URLs are allowed.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with embedded credentials are not allowed.".to_string());
    }

    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "Missing hostname.".to_string())?
        .to_ascii_lowercase();
    let host = raw_host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(&raw_host);

    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return Err("Local or internal hostnames are blocked.".to_string());
    }

    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_private_ip(ip) {
            return Err("Private or loopback IP addresses are blocked.".to_string());
        }
    }

    Ok(parsed)
}

/// Async SSRF guard combining lexical validation with DNS resolution checks
/// to block hostnames (e.g. `127.0.0.1.nip.io` or rebinding records) that resolve
/// to private, loopback, link-local, or cloud metadata IP addresses.
pub async fn validate_safe_https_url_with_dns<F, Fut>(
    raw_url: &str,
    lookup: F,
) -> Result<Url, String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<IpAddr>, String>>,
{
    let parsed = validate_safe_https_url(raw_url)?;
    let raw_host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let host = raw_host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(&raw_host);

    if host.parse::<IpAddr>().is_ok() {
        return Ok(parsed);
    }

    let addrs = lookup(host.to_string()).await?;
    if addrs.is_empty() {
        return Err("Hostname could not be resolved.".to_string());
    }
    for ip in addrs {
        if is_private_ip(ip) {
            return Err("Hostname resolves to a private or loopback IP address.".to_string());
        }
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_public_https_and_blocks_ssrf_targets() {
        assert!(validate_safe_https_url("https://docs.example.com/guide?ref=1").is_ok());

        let blocked = [
            "http://example.com/page",
            "https://user:pass@example.com/page",
            "https://localhost/admin",
            "https://sub.localhost/api",
            "https://service.local/health",
            "https://127.0.0.1:8080/secret",
            "https://169.254.169.254/latest/meta-data/",
            "https://10.0.0.1/internal",
            "https://172.16.5.1/internal",
            "https://192.168.1.1/router",
            "https://[::1]/secret",
            "https://[fe80::1]/link",
            "https://[febf::1]/link-upper",
            "https://[fc00::1]/ula",
        ];
        for u in blocked {
            assert!(
                validate_safe_https_url(u).is_err(),
                "Expected {u} to be blocked"
            );
        }
    }

    #[tokio::test]
    async fn blocks_dns_rebinding_to_private_ips() {
        let blocked =
            validate_safe_https_url_with_dns("https://127.0.0.1.nip.io/secret", |_| async {
                Ok(vec![IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))])
            })
            .await;
        assert!(blocked.is_err());

        let allowed =
            validate_safe_https_url_with_dns("https://docs.example.com/guide", |_| async {
                Ok(vec![IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34))])
            })
            .await;
        assert!(allowed.is_ok());
    }
}
