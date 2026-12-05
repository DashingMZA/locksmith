//! How the API hands an email to whoever sends it: SMTP (Mailpit locally, any relay in a
//! self-hosted install) or an SQS queue (Locksmith Cloud, where a mailer function outside the
//! API's network sends it).
//!
//! Failures are fixed slugs: provider text never reaches a row, a log or a response (N1
//! decision 7). Nothing here logs a credential or an address.

use std::future::Future;
use std::pin::Pin;
use std::time::{Duration, SystemTime};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use lettre::message::header::ContentType;
use lettre::message::{Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials as SmtpCredentials;
use lettre::{AsyncSmtpTransport, AsyncTransport as _, Message, Tokio1Executor};
use ls_proxy::aws::{Credentials, sigv4};
use reqwest::Url;
use secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use zeroize::Zeroizing;

/// An image the HTML shows as `cid:<content_id>` (the logo): sent inline with the email.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InlineImage {
    pub filename: String,
    pub content_type: String,
    /// Base64.
    pub content: String,
    pub content_id: String,
}

/// One rendered email. No secret value can be in it: it is written from an allow-listed payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboundMail {
    pub to: String,
    pub subject: String,
    pub html: String,
    pub text: String,
    /// The same key twice sends one email (the delivery row's id).
    pub idempotency_key: String,
    pub inline: &'static [InlineImage],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MailErrorCode {
    Unreachable,
    Rejected,
    NoRecipient,
}

impl MailErrorCode {
    /// The slug stored in `notification_deliveries.last_error_code`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unreachable => "email.unreachable",
            Self::Rejected => "email.rejected",
            Self::NoRecipient => "email.no_recipient",
        }
    }

    /// The ledger's `reason` for a final failure.
    pub fn reason(self) -> ls_audit::Code {
        ls_audit::Code::new(match self {
            Self::Unreachable => "unreachable",
            Self::Rejected => "rejected",
            Self::NoRecipient => "no_recipient",
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MailError {
    pub code: MailErrorCode,
    /// True when trying again cannot help.
    pub permanent: bool,
}

impl MailError {
    /// The relay or queue did not take the email; a later try may work.
    pub const UNREACHABLE: Self = Self {
        code: MailErrorCode::Unreachable,
        permanent: false,
    };
    /// The relay refused the email for good.
    pub const REJECTED: Self = Self {
        code: MailErrorCode::Rejected,
        permanent: true,
    };
}

pub type MailFuture<'a> = Pin<Box<dyn Future<Output = Result<(), MailError>> + Send + 'a>>;

pub trait Mailer: Send + Sync {
    /// `smtp` or `queue`, for logs and tests.
    fn kind(&self) -> &'static str;
    fn send<'a>(&'a self, mail: &'a OutboundMail) -> MailFuture<'a>;
}

/// An SMTP relay (`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, and optionally `SMTP_SECURE=1`,
/// `SMTP_USER`, `SMTP_PASSWORD`). No `Debug`/`Clone`: it holds the password.
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub from: String,
    /// TLS from the first byte (port 465). Without it and without a user the connection is
    /// plain, which is for a local sink only; with a user it must upgrade with STARTTLS.
    pub secure: bool,
    pub user: Option<String>,
    pub password: Option<SecretString>,
}

/// The mail queue (`LOCKSMITH_MAIL_QUEUE_URL`) and the AWS keys this process runs with
/// (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`: what Lambda
/// sets for its execution role). No `Debug`/`Clone`: it holds the keys.
pub struct QueueConfig {
    pub queue_url: String,
    pub region: Option<String>,
    pub access_key_id: String,
    pub secret_access_key: SecretString,
    pub session_token: Option<SecretString>,
}

/// The mail transport this deployment configures: SMTP, else the queue.
pub enum MailConfig {
    Smtp(SmtpConfig),
    Queue(QueueConfig),
}

/// The configuration cannot make a mailer (a static label, never a value).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidMailConfig(pub &'static str);

impl MailConfig {
    pub fn build(&self) -> Result<Box<dyn Mailer>, InvalidMailConfig> {
        Ok(match self {
            Self::Smtp(c) => Box::new(SmtpMailer::new(c)?),
            Self::Queue(c) => Box::new(QueueMailer::new(c)?),
        })
    }
}

const TIMEOUT: Duration = Duration::from_secs(5);

pub struct SmtpMailer {
    from: Mailbox,
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

impl SmtpMailer {
    pub fn new(c: &SmtpConfig) -> Result<Self, InvalidMailConfig> {
        let from = c.from.parse().map_err(|_| InvalidMailConfig("smtp_from"))?;
        let mut builder = if c.secure {
            AsyncSmtpTransport::<Tokio1Executor>::relay(&c.host)
        } else if c.user.is_some() {
            // Anything with a password must use TLS.
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&c.host)
        } else {
            Ok(AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(
                &c.host,
            ))
        }
        .map_err(|_| InvalidMailConfig("smtp_host"))?
        .port(c.port)
        .timeout(Some(TIMEOUT));
        if let Some(user) = &c.user {
            let password = c
                .password
                .as_ref()
                .map(|p| p.expose_secret().to_owned())
                .unwrap_or_default();
            builder = builder.credentials(SmtpCredentials::new(user.clone(), password));
        }
        Ok(Self {
            from,
            transport: builder.build(),
        })
    }

    /// The MIME message: text and HTML alternatives, the HTML with its inline images.
    fn message(&self, m: &OutboundMail) -> Option<Message> {
        let mut related = MultiPart::related().singlepart(SinglePart::html(m.html.clone()));
        for image in m.inline {
            let bytes = B64.decode(image.content.as_bytes()).ok()?;
            let kind = ContentType::parse(&image.content_type).ok()?;
            related = related
                .singlepart(Attachment::new_inline(image.content_id.clone()).body(bytes, kind));
        }
        Message::builder()
            .from(self.from.clone())
            .to(m.to.parse().ok()?)
            .subject(m.subject.clone())
            .message_id(Some(format!("<{}@locksmith>", m.idempotency_key)))
            .multipart(
                MultiPart::alternative()
                    .singlepart(SinglePart::plain(m.text.clone()))
                    .multipart(related),
            )
            .ok()
    }
}

impl Mailer for SmtpMailer {
    fn kind(&self) -> &'static str {
        "smtp"
    }

    fn send<'a>(&'a self, mail: &'a OutboundMail) -> MailFuture<'a> {
        Box::pin(async move {
            // An address or image that cannot be written into a message will never send.
            let message = self.message(mail).ok_or(MailError::REJECTED)?;
            match self.transport.send(message).await {
                Ok(_) => Ok(()),
                Err(e) if e.is_permanent() => Err(MailError::REJECTED),
                Err(_) => Err(MailError::UNREACHABLE),
            }
        })
    }
}

/// Hands the email to an SQS queue with one signed `SendMessage` call. The API needs no mail
/// provider key and no route to the internet beyond AWS's own endpoints, which it reaches over
/// IPv6 (the dual-stack endpoint).
pub struct QueueMailer {
    client: reqwest::Client,
    queue_url: String,
    endpoint: Url,
    region: String,
    credentials: Credentials,
}

/// The region of an AWS queue URL (`https://sqs.<region>.amazonaws.com/...`).
fn queue_region(url: &Url) -> Option<&str> {
    let host = url.host_str()?;
    let region = host.strip_prefix("sqs.")?.strip_suffix(".amazonaws.com")?;
    (!region.is_empty() && !region.contains('.')).then_some(region)
}

impl QueueMailer {
    pub fn new(c: &QueueConfig) -> Result<Self, InvalidMailConfig> {
        let invalid = InvalidMailConfig("mail_queue_url");
        let url = Url::parse(&c.queue_url).map_err(|_| invalid)?;
        // An AWS queue is reached at the region's dual-stack endpoint; anything else (a local
        // stand-in) at the address the URL names.
        let endpoint = match queue_region(&url) {
            Some(region) => Url::parse(&format!("https://sqs.{region}.api.aws/")),
            None => url.join("/"),
        }
        .map_err(|_| invalid)?;
        let region = c
            .region
            .clone()
            .or_else(|| queue_region(&url).map(str::to_owned))
            .unwrap_or_else(|| "us-east-1".to_owned());
        let client = ls_http::builder()
            .map_err(|_| InvalidMailConfig("mail_client"))?
            .connect_timeout(Duration::from_secs(3))
            .timeout(TIMEOUT)
            .build()
            .map_err(|_| InvalidMailConfig("mail_client"))?;
        let secret = |s: &SecretString| Zeroizing::new(s.expose_secret().to_owned());
        Ok(Self {
            client,
            queue_url: c.queue_url.clone(),
            endpoint,
            region,
            credentials: Credentials {
                access_key_id: c.access_key_id.clone(),
                secret_access_key: secret(&c.secret_access_key),
                session_token: c.session_token.as_ref().map(secret),
            },
        })
    }
}

/// The message a mailer function reads from the queue.
fn queue_message(m: &OutboundMail) -> String {
    serde_json::json!({
        "v": 1,
        "to": m.to,
        "subject": m.subject,
        "html": m.html,
        "text": m.text,
        "idempotency_key": m.idempotency_key,
        "inline": m.inline,
    })
    .to_string()
}

impl Mailer for QueueMailer {
    fn kind(&self) -> &'static str {
        "queue"
    }

    fn send<'a>(&'a self, mail: &'a OutboundMail) -> MailFuture<'a> {
        Box::pin(async move {
            let body = serde_json::json!({
                "QueueUrl": self.queue_url,
                "MessageBody": queue_message(mail),
            })
            .to_string();
            let host = match (self.endpoint.host_str(), self.endpoint.port()) {
                (Some(h), Some(p)) => format!("{h}:{p}"),
                (Some(h), None) => h.to_owned(),
                (None, _) => return Err(MailError::UNREACHABLE),
            };
            let headers = vec![
                ("host".to_owned(), host),
                (
                    "content-type".to_owned(),
                    "application/x-amz-json-1.0".to_owned(),
                ),
                (
                    "x-amz-target".to_owned(),
                    "AmazonSQS.SendMessage".to_owned(),
                ),
            ];
            let amz_date = sigv4::amz_date(SystemTime::now());
            let signed = sigv4::sign(
                &sigv4::Request {
                    method: "POST".to_owned(),
                    path: "/".to_owned(),
                    query: String::new(),
                    headers: headers.clone(),
                    payload_hash: Sha256::digest(body.as_bytes())
                        .iter()
                        .map(|b| format!("{b:02x}"))
                        .collect(),
                },
                &self.credentials,
                &sigv4::Scope {
                    date: amz_date[..8].to_owned(),
                    region: self.region.clone(),
                    service: "sqs".to_owned(),
                },
                &amz_date,
                &[],
            );
            let mut request = self.client.post(self.endpoint.clone()).body(body);
            for (name, value) in headers.iter().skip(1) {
                request = request.header(name.as_str(), value.as_str());
            }
            for (name, value) in &signed.headers {
                request = request.header(*name, value.as_str());
            }
            // Any failure, whatever the queue said, is the same retryable slug.
            match request.send().await {
                Ok(r) if r.status().is_success() => Ok(()),
                _ => Err(MailError::UNREACHABLE),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn queue(url: &str, region: Option<&str>) -> QueueMailer {
        QueueMailer::new(&QueueConfig {
            queue_url: url.to_owned(),
            region: region.map(str::to_owned),
            access_key_id: "test".to_owned(),
            secret_access_key: SecretString::from("test".to_owned()),
            session_token: None,
        })
        .ok()
        .unwrap()
    }

    #[test]
    fn an_aws_queue_is_reached_at_its_regions_dual_stack_endpoint() {
        let q = queue(
            "https://sqs.eu-west-1.amazonaws.com/123456789012/mail",
            None,
        );
        assert_eq!(q.endpoint.as_str(), "https://sqs.eu-west-1.api.aws/");
        assert_eq!(q.region, "eu-west-1");
        // The configured region wins for signing.
        let q = queue(
            "https://sqs.eu-west-1.amazonaws.com/1/mail",
            Some("us-east-2"),
        );
        assert_eq!(q.region, "us-east-2");
    }

    #[test]
    fn a_stand_in_queue_is_reached_where_its_url_says() {
        let q = queue("http://127.0.0.1:4566/000000000000/mail", None);
        assert_eq!(q.endpoint.as_str(), "http://127.0.0.1:4566/");
        assert_eq!(q.region, "us-east-1");
        assert!(
            QueueMailer::new(&QueueConfig {
                queue_url: "not a url".to_owned(),
                region: None,
                access_key_id: "test".to_owned(),
                secret_access_key: SecretString::from("test".to_owned()),
                session_token: None,
            })
            .is_err()
        );
    }

    #[test]
    fn the_queue_message_is_version_one_with_the_images() {
        let inline: &'static [InlineImage] = Box::leak(Box::new([InlineImage {
            filename: "locksmith-light.png".into(),
            content_type: "image/png".into(),
            content: "aGk=".into(),
            content_id: "locksmith-logo-light".into(),
        }]));
        let m = OutboundMail {
            to: "owner@acme.test".into(),
            subject: "Hello".into(),
            html: "<p>hi</p>".into(),
            text: "hi".into(),
            idempotency_key: "0193a2b0-0000-7000-8000-000000000001".into(),
            inline,
        };
        let v: serde_json::Value = serde_json::from_str(&queue_message(&m)).unwrap();
        assert_eq!(
            v,
            serde_json::json!({
                "v": 1, "to": "owner@acme.test", "subject": "Hello", "html": "<p>hi</p>", "text": "hi",
                "idempotency_key": "0193a2b0-0000-7000-8000-000000000001",
                "inline": [{ "filename": "locksmith-light.png", "content_type": "image/png",
                             "content": "aGk=", "content_id": "locksmith-logo-light" }],
            })
        );
    }

    #[test]
    fn smtp_settings_that_cannot_work_are_refused() {
        let config = |from: &str| SmtpConfig {
            host: "localhost".into(),
            port: 1025,
            from: from.into(),
            secure: false,
            user: None,
            password: None,
        };
        assert!(SmtpMailer::new(&config("Locksmith <alerts@locksmith.test>")).is_ok());
        assert_eq!(
            SmtpMailer::new(&config("not an address")).err(),
            Some(InvalidMailConfig("smtp_from"))
        );
    }
}
