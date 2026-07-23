# Digital Market — Bot specification

**Archetype:** commerce

**Voice:** professional and concise — write every user-facing message, button label, error, and empty state in this voice.

Anonymous, public Telegram marketplace for digital services, items, and vouchers. Listings are browsable by anyone. Sellers can post anonymously or register with email; buyers must provide an email (temp-mail allowed) to complete purchases. Admin-mediated messaging and payments via in-bot cryptocurrency addresses or external payment links. A 40% per-sale commission is applied to sellers.

> This is the complete contract for the bot. Implement EVERY entry point, flow, feature, integration, and edge case below. The completeness review checks the bot against this document after each build pass.

## Primary audience

- Buyers: general public seeking digital goods/services and vouchers
- Sellers: individuals who prefer anonymity but may optionally register with email

## Success criteria

- Users can browse and search listings
- Sellers can create and manage listings
- Buyers can complete purchases with email and payment methods
- Admin can moderate listings and messages
- System tracks commissions and order status

## Entry points

Every feature must be reachable from the bot's command/button surface (button-first; only /start and /help are slash commands).

- **/start** (command, actor: user, command: /start) — Open the main menu
- **Browse Listings** (button, actor: user, callback: browse:start) — View available categories and search listings
- **Create Listing** (button, actor: user, callback: seller:start) — Begin the guided listing creation form
- **Purchase Item** (button, actor: user, callback: purchase:start) — Initiate purchase flow for selected listing
- **Contact Admin** (button, actor: user, callback: admin:contact) — Send message to admin for support or disputes

## Flows

### Browse/Search
_Trigger:_ /browse or button

1. Display categories
2. Search listings
3. View listing details
4. See seller contact policy

_Data touched:_ Listing

### Seller Listing Creation
_Trigger:_ /create or button

1. Select listing type
2. Fill guided form (title, description, price, qty, media)
3. Choose payment instructions (crypto address or external link)
4. Option to register account or post anonymously

_Data touched:_ Listing, User

### Buyer Purchase
_Trigger:_ button or listing selection

1. Provide email/temp-mail
2. Select payment method
3. Mark payment sent if external
4. Admin verifies and updates order status

_Data touched:_ Order, Listing

### Admin Messaging
_Trigger:_ button or admin message

1. Buyer sends message to admin
2. Admin reviews and forwards to seller if needed
3. Admin updates order status

_Data touched:_ Message, Order

### Commission Handling
_Trigger:_ order completion

1. System records 40% commission
2. Admin handles payouts manually

_Data touched:_ Order, User

## Data entities

Durable data (must survive a restart) uses the toolkit's persistent store, never in-memory maps.

- **User** _(retention: persistent)_ — Buyer or seller with optional registered account (email) or anonymous token
  - fields: id, email (optional), token (optional), is_admin
- **Listing** _(retention: persistent)_ — Digital service/item/voucher for sale
  - fields: id, title, description, category, price, quantity, media, seller_id, stock_status, payment_instructions
- **Order** _(retention: persistent)_ — Completed purchase transaction
  - fields: id, listing_snapshot, buyer_email, payment_method, status, timestamps, commission_applied
- **Admin** _(retention: persistent)_ — Owner-managed account with moderation and messaging controls
  - fields: id, telegram_id, permissions

## Integrations

- **Telegram** (required) — Bot API messaging
- **Email** (required) — Send purchase receipts and deliverables
- **Payment** (required) — Store cryptocurrency wallet addresses and external payment links
Call external APIs against their real contract (correct endpoints, ids, params); credentials from env. Do not fake responses.

## Owner controls

- Approve or reject listings
- Moderate messages
- Configure commission rates
- Manage admin accounts
- View order history and commissions

## Notifications

- New listing notification to admin
- New order notification to admin
- Dispute notification to admin

## Permissions & privacy

- Anonymous users can browse but not purchase
- Buyers must provide email for purchase
- Admin-mediated messaging only
- No phone number collection or verification

## Edge cases

- User attempts to purchase without valid email
- Seller tries to modify listing after purchase
- Admin fails to verify payment for external link
- Multiple buyers attempt to purchase same item simultaneously

## Required tests

- Verify user can browse and search listings
- Test seller listing creation flow
- Validate buyer purchase flow with email and payment methods
- Confirm admin can moderate messages and update order status
- Check commission calculation and tracking

## Assumptions

- Email is the only registration method
- Buyers must provide email for purchase
- Listings never expire until sold or out-of-stock
- Admin-mediated messaging is the only communication method
- Crypto addresses and external payment links are the only payment methods
- 40% commission is the default rate
- Admin handles payouts manually
