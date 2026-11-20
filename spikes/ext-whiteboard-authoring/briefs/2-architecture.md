Draw an architecture diagram of an online shop: twenty nodes in five groups. Draw each group as a titled background
box behind its nodes, with the group's nodes and its background grouped together so they move as one, and give each
group its own colour.

- Clients: Web app, iOS app, Android app
- Edge: CDN, Load balancer, API gateway
- Services: Auth service, Catalog service, Cart service, Order service, Payment service, Notification service
- Data: PostgreSQL, Redis cache, Search index, Object storage, Event bus
- External: Stripe, Email provider, Analytics

Arrows, each attached at both ends, with the label given where there is one:
Web app -> CDN "static assets"; Web app -> Load balancer "HTTPS"; iOS app -> Load balancer "HTTPS";
Android app -> Load balancer "HTTPS"; CDN -> Object storage "origin"; Load balancer -> API gateway;
API gateway -> Auth service "verify token"; API gateway -> Catalog service; API gateway -> Cart service;
API gateway -> Order service; Catalog service -> Search index "query"; Catalog service -> PostgreSQL;
Cart service -> Redis cache; Order service -> PostgreSQL; Order service -> Payment service "charge";
Payment service -> Stripe "API"; Order service -> Event bus "order.created";
Event bus -> Notification service "consume"; Notification service -> Email provider "send";
Event bus -> Analytics "stream".

Lay it out so that it reads clearly: labels legible, arrows not crossing boxes where you can avoid it.
