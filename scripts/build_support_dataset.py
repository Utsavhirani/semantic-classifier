"""Build the support-bot starter dataset (data/support_bot/*.jsonl).

All messages are hand-written. One message per line, grouped by leaf path. Labelling
rules are in data/support_bot/README.md.

    .venv/Scripts/python scripts/build_support_dataset.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))

from semclf.data import dump_jsonl  # noqa: E402
from semclf.schema import Example, Project  # noqa: E402

OUT = ROOT / "data" / "support_bot"
TRAIN_PER_LEAF = 35
TEST_PER_LEAF = 10

# Defaults chosen with scripts/baselines.py: kNN on bge-small, one threshold tuned on a
# validation split of the training data (target 97% accuracy on kept messages).
DEFAULT_NODE = {"method": "knn", "threshold": 0.88, "confidence": "prob"}

TREE = {
    "name": "support-bot",
    "embedder": {"kind": "local", "model": "BAAI/bge-small-en-v1.5"},
    "nodes": [
        {**DEFAULT_NODE, "path": [], "labels": ["insignificant", "significant"]},
        {
            **DEFAULT_NODE,
            "path": ["insignificant"],
            "labels": ["greeting", "thanks", "acknowledgement", "small_talk"],
        },
        {
            **DEFAULT_NODE,
            "path": ["significant"],
            "labels": ["billing", "order", "technical", "account", "complaint"],
        },
        {
            **DEFAULT_NODE,
            "path": ["significant", "billing"],
            "labels": ["double_charge", "invoice", "payment_failed"],
        },
        {
            **DEFAULT_NODE,
            "path": ["significant", "order"],
            "labels": ["status", "cancel", "return"],
        },
    ],
}

# ---------------------------------------------------------------------------------------
# Training messages: 35 per leaf
# ---------------------------------------------------------------------------------------

TRAIN = {
    "insignificant/greeting": """
hi
hello
hey
hey there
hi there!
hello, anyone there?
good morning
good afternoon
good evening
hii
helloo
hey, how's it going
morning!
hi team
hello support
yo
hey hey
greetings
hi, I'm back
hello again
hey! hope you're doing well
namaste
hi good morning
hey bot
hello there friend
is anyone here
hiya
heyy
good morning team
hello hello
hi friend
howdy
hi again
evening!
hi, good evening
""",
    "insignificant/thanks": """
thanks
thank you
thanks a lot
thank you so much
thx
ty
thanks mate
many thanks
much appreciated
appreciate it
thanks for the help
thank you for your help
that was helpful, thanks
great, thanks
thanks a ton
thank you very much
cheers
thanks, that solved it
awesome thank you
thank u
tysm
thanks for sorting that out
really appreciate your quick response
you've been very helpful
perfect, thanks!
thanks for your patience
thank you, have a nice day
thanks buddy
grateful for the help
nice, thank you
thanks so much for the quick fix
super helpful, thanks
dhanyavaad
shukriya
thanks, that's all I needed
""",
    "insignificant/acknowledgement": """
ok
okay
ok cool
got it
sure
alright
fine
noted
understood
k
kk
okie
cool
yes
yeah
yep
no
nope
makes sense
alright then
sounds good
ok will do
I see
oh okay
right
fair enough
ok np
sure thing
yes please
no thanks
hmm ok
ohh got it
done
okay understood
ok great
""",
    "insignificant/small_talk": """
how are you
how are you doing?
are you a bot?
are you a real person
what's your name
who am I talking to
lol
haha
nice weather today
what's up
how's your day going
do you like your job
you're funny
tell me a joke
I'm bored
what can you do
are you human or AI
that's cool
wow
interesting
nice
have a great weekend
happy diwali!
merry christmas
good night
bye
see you
take care
I'm just browsing
nothing, never mind
sorry wrong chat
just testing this chat
do you ever sleep
how's the weather where you are
😊
""",
    "significant/billing/double_charge": """
I was charged twice
I got charged two times for the same order
double charge on my credit card
you charged me twice for one purchase
there are two identical charges on my statement
my card was debited twice
amount deducted twice from my account
why do I see the same payment two times
duplicate transaction on my bank statement
I paid once but was billed twice
charged twice for my subscription this month
there's an extra charge I don't recognize
you overcharged me
I was charged more than the price shown
the amount charged is higher than my order total
got billed 2x for a single item
money got deducted two times
two debits for one order, please fix
my UPI payment went through twice
I see a duplicate charge from your store
please refund the duplicate payment
bank shows two payments of 499
charged twice when I clicked pay
double deduction on my debit card
why was I billed again for something I already paid for
my subscription renewed twice
the charge appeared twice in my account
extra amount deducted from my wallet
charged for shipping twice
payment taken twice, need the extra back
paid 1200 but 2400 was deducted
you took money twice from my card
duplicate billing on my account
I've been double billed
statement shows the same charge two times
""",
    "significant/billing/invoice": """
send me the invoice
where can I download my invoice
I need a receipt for my purchase
can I get a GST invoice
please email me the bill for order 4521
invoice is missing from my order details
I need an invoice with my company name
how do I get a tax invoice
can you resend the receipt
the invoice has the wrong address
need a copy of last month's bill
where do I find my billing history
I didn't receive an invoice by email
please add my GSTIN to the invoice
can I get a proforma invoice before paying
download receipt for my subscription
my invoice shows the wrong amount
I need invoices for all my orders this year for accounting
can you change the name on my invoice
where is the payment receipt
the invoice pdf won't open
send me a detailed bill
I want an itemized receipt
need the invoice for reimbursement
can you share the billing statement
how to get invoice for an old order
the receipt doesn't show tax breakdown
request invoice copy
I need the bill for warranty purposes
where's my order invoice
please provide a VAT invoice
invoice number missing
can I get the invoice in my company's name instead of mine
my company needs a purchase receipt
can you mail me a printed invoice
""",
    "significant/billing/payment_failed": """
my payment failed
card declined at checkout
payment is not going through
UPI payment failed but money was deducted
transaction failed, what do I do
I can't complete the payment
the payment page keeps showing an error
my card keeps getting rejected
net banking payment failed
payment pending for hours
money debited but order not placed
why was my payment declined
checkout fails every time I pay
payment unsuccessful but amount deducted from bank
can't pay with my credit card
the payment got stuck on processing
my wallet payment didn't go through
OTP not received for payment
payment timed out
gpay transaction failed
paid but order still shows payment pending
EMI payment failed
auto-pay for my subscription failed
my renewal payment bounced
I tried three cards, none worked
payment error at checkout
the bank says payment successful but your site says failed
how do I retry a failed payment
failed transaction, when will I get my money back
my debit card isn't accepted
payment gateway error
paytm payment failed
order not confirmed after payment
international card not working for payment
paypal payment declined
""",
    "significant/order/status": """
where is my order
when will my order arrive
track my order
my package hasn't arrived yet
order status for #88123
it's been 10 days and no delivery
has my order shipped yet
the tracking hasn't updated in 3 days
expected delivery date?
my order is late
delivery was supposed to be yesterday
where is my parcel
can you check my shipment
order shows delivered but I didn't get it
when will it be dispatched
is my order out for delivery
courier tracking number please
my order is stuck in transit
how long does shipping take to Ahmedabad
the delivery guy never came
any update on my order
my order says processing for a week
can I get an ETA for my delivery
the tracking link shows nothing
order still not shipped
what's the status of my last order
my item hasn't been delivered
why is my delivery delayed
has my order been packed
I ordered on Monday, when will it come
the shipment is showing delayed
can you tell me where my package is right now
delivery partner not responding
order not received yet
need delivery update for my order
""",
    "significant/order/cancel": """
cancel my order
I want to cancel my order
how do I cancel an order
please cancel order 4521
can I cancel before it ships
I ordered by mistake, cancel it
cancel the last order I placed
I changed my mind, cancel please
cancellation request for my order
I don't want the order anymore
stop my order from shipping
cancel order and refund me
how can I cancel my purchase
is it too late to cancel
the cancel button is not showing for my order
I accidentally ordered twice, cancel one
please cancel the pre-order
I need to cancel the item I ordered today
can you cancel the delivery
I want to cancel because delivery is too slow
withdraw my order
cancel the whole order please
can I cancel just one item from my order
I placed a wrong order, need to cancel
cancel it, I found it cheaper elsewhere
how long does cancellation take
my cancellation wasn't processed
I requested cancellation yesterday, still not cancelled
undo my order
abort the purchase please
cancel order no 77812
I'd like to cancel the shoes I ordered
cancel and refund to original payment
don't ship my order
please void my order
""",
    "significant/order/return": """
I want to return my order
how do I return an item
the product is damaged, I want to return it
return request for my shoes
wrong size, need to exchange
I received the wrong item
the item is defective
I want a refund for the product I returned
when will I get my refund for the return
can I return this after 10 days
the product doesn't match the description
item arrived broken
I want to exchange for a different color
how to schedule a pickup for return
return pickup didn't happen
the quality is bad, I want to send it back
what is your return policy
refund for returned item not received
I got a used product, want to return
missing parts in the package, want replacement
can I exchange instead of refund
the shirt doesn't fit, return please
my return was rejected, why
how long does the refund take after return
received an expired product
want to replace the damaged item
send me a replacement
the box arrived empty
size too small, need a bigger one
how do I print the return label
I returned it a week ago, where's my money
product stopped working after 2 days, return it
the color is different from the picture
I want to send back the headphones
please extend my return window
""",
    "significant/technical": """
the app keeps crashing
website is not loading
I'm getting an error when I open the app
the page is blank
app freezes on the home screen
can't add items to cart
search isn't working
the checkout button does nothing when I tap it
images are not loading
app crashes after the latest update
I get error 500 on your site
the website is very slow
notifications aren't working
the app won't install on my phone
coupon code field is not working
the filter options are broken
I can't upload a photo for my review
the app logs me out randomly
the site doesn't work on Safari
the screen goes white after I click buy
the app is stuck on the loading screen
your link is broken
the chat keeps disconnecting
app not opening on Android
I see "something went wrong" everywhere
can't scroll on the product page
dark mode is broken
the cart keeps emptying itself
the app drains my battery
my order history page shows an error
the language setting won't change
video on the product page won't play
the website shows a 404
the update failed on iOS
buttons are overlapping on my screen
""",
    "significant/account": """
I forgot my password
can't log in to my account
how do I reset my password
I want to change my email address
please delete my account
my account is locked
I'm not getting the OTP to log in
how to change my phone number
update my delivery address in my profile
someone hacked my account
I want to change my username
how do I enable two factor authentication
I didn't sign up but got an account created email
merge my two accounts
my account got suspended, why
how do I deactivate my profile
the password reset link expired
I can't verify my email
change the name on my account
log out from all devices
I want to unsubscribe from emails
how do I update my profile picture
my login says invalid credentials
my account shows someone else's details
I want to download my personal data
reset link not coming to my email
how do I change my password
I lost access to my old email, how do I log in
remove my saved card
manage my saved addresses
update my date of birth
I can't sign up, it says email already exists
link my google account
turn off marketing messages
cancel my membership
""",
    "significant/complaint": """
this is the worst service ever
I'm very disappointed with your company
I want to speak to a manager
let me talk to a real human
your customer service is terrible
I've been waiting forever and nobody helps
this is unacceptable
I'm going to file a complaint
I will never shop here again
your agents are rude
nobody answers my emails
I'm fed up with this
this is the third time I'm contacting you
I want to escalate this issue
transfer me to a human agent
your company is a scam
I'm extremely unhappy
I will post about this on social media
you guys keep making excuses
the delivery guy was rude to me
I demand compensation
why is it so hard to get help
I'm very frustrated
the support executive hung up on me
I'm going to report you to consumer court
this experience has been horrible
nobody solved my problem
you promised a callback and never called
I want to give feedback about bad service
your service has gone downhill
I'm losing my patience
connect me to customer care
I need to raise a grievance
pathetic service
your app and your service are both useless
""",
}

# ---------------------------------------------------------------------------------------
# Test messages: written separately from training, 10 ordinary paraphrases per leaf
# ---------------------------------------------------------------------------------------

TEST = {
    "insignificant/greeting": """
hey there, good afternoon
hi hi
hello, is this support?
good morning, anyone online?
hey folks
hi there team
helo
hey!! hello
hello sir
hi ma'am
""",
    "insignificant/thanks": """
thanks a bunch
thank you so so much
really appreciate the help
thanks for the quick reply
that helps, thank you
big thanks
thank you kindly
thanks again
much obliged
brilliant, thanks a lot
""",
    "insignificant/acknowledgement": """
okay got it
alright cool
yup
ok sure
understood, okay
kk cool
fine by me
alright, makes sense
oh I see
ya ok
""",
    "insignificant/small_talk": """
how's it going with you?
are you a robot
what is your name bot
haha that's funny
have a good day
bye for now
do you have feelings
happy new year!
just looking around
you are pretty smart
""",
    "significant/billing/double_charge": """
I've been charged two times for the same thing
there are 2 debits of 799 for one order
why did you bill me twice
duplicate payment taken from my card
my bank statement shows a repeated charge
I was overcharged on my last order
the same amount got deducted again
charged extra after payment
two charges for one subscription
you billed me double
""",
    "significant/billing/invoice": """
please send the invoice for my recent order
how can I get a GST bill
receipt not received
I need the invoice for office reimbursement
where can I see past invoices
the invoice has a spelling mistake in my name
email me my receipt
need tax invoice with GSTIN
can I download the bill as pdf
invoice for order 9981 please
""",
    "significant/billing/payment_failed": """
my payment did not go through
card got declined again
UPI failed and money got cut
the transaction keeps failing
can't pay using net banking
payment stuck on pending
amount debited but order not confirmed
my credit card was rejected at checkout
payment failure while placing order
unable to make payment
""",
    "significant/order/status": """
when is my package coming
where's my parcel at
tracking shows no update
the order hasn't reached me
delivery is delayed again
can you check when it ships
is my order dispatched yet
my parcel is late by a week
status of order 55410?
it says delivered but nothing came
""",
    "significant/order/cancel": """
please cancel my recent order
I want to cancel what I bought
can I still cancel my order
cancel the order I placed by mistake
how to cancel order on app
I no longer need this, cancel it
I want to cancel one item
cancel it before shipping please
my cancellation is not done yet
please don't send my order, cancel
""",
    "significant/order/return": """
I need to return this product
the item came damaged
got the wrong product
want to exchange for a larger size
how do I send this back
refund for my return is pending
the product is faulty
return pickup is not scheduled
item is not as described
I want a replacement for the broken one
""",
    "significant/technical": """
app crashing on startup
site not opening
getting error while loading page
the app is very slow
cannot add to cart, it shows an error
search results don't load
app hangs after update
website keeps showing 503
pictures not visible on the app
the app won't open on my iphone
""",
    "significant/account": """
reset my password please
I can't login
change my registered email
delete my profile permanently
account blocked after wrong attempts
OTP for login not coming
update my mobile number
my account was hacked
how to turn on 2FA
password reset email not received
""",
    "significant/complaint": """
this service is awful
I want to talk to your supervisor
get me a human please
I'm really unhappy with how I've been treated
worst experience ever
nobody is helping me
I'm going to complain about this
your support team is useless
I've had enough of this
I need to escalate this
""",
}

# ---------------------------------------------------------------------------------------
# Hard test cases: (text, leaf, difficulty tag)
# ---------------------------------------------------------------------------------------

HARD = [
    # mixed: an insignificant phrase plus a real request -> the request wins
    ("thanks, but where is my order?", "significant/order/status", "mixed"),
    ("hi, I was charged twice for my order", "significant/billing/double_charge", "mixed"),
    ("ok but I still haven't got my refund for the return", "significant/order/return", "mixed"),
    ("hello, I forgot my password", "significant/account", "mixed"),
    ("thank you! also can I get the invoice?", "significant/billing/invoice", "mixed"),
    ("good morning, my app keeps crashing", "significant/technical", "mixed"),
    ("lol the app crashed again", "significant/technical", "mixed"),
    ("ok cancel it then", "significant/order/cancel", "mixed"),
    ("fine, I'll wait. when will it be delivered?", "significant/order/status", "mixed"),
    ("thanks for nothing, this service is useless", "significant/complaint", "mixed"),
    # typo
    ("wher is my odrer", "significant/order/status", "typo"),
    ("i was chraged twise", "significant/billing/double_charge", "typo"),
    ("cant login to my acount", "significant/account", "typo"),
    ("pls cancle my order", "significant/order/cancel", "typo"),
    ("paymnt faild", "significant/billing/payment_failed", "typo"),
    ("need invocie", "significant/billing/invoice", "typo"),
    ("thnx", "insignificant/thanks", "typo"),
    ("helo der", "insignificant/greeting", "typo"),
    ("app is crashng", "significant/technical", "typo"),
    ("wnt to retrun the item", "significant/order/return", "typo"),
    # hinglish (Hindi in Latin script)
    ("mera order kab aayega", "significant/order/status", "hinglish"),
    ("paise do baar kat gaye", "significant/billing/double_charge", "hinglish"),
    ("payment fail ho gaya par paise kat gaye", "significant/billing/payment_failed", "hinglish"),
    ("order cancel karna hai", "significant/order/cancel", "hinglish"),
    ("password bhool gaya", "significant/account", "hinglish"),
    ("app chal nahi raha", "significant/technical", "hinglish"),
    ("bahut bekar service hai", "significant/complaint", "hinglish"),
    ("dhanyavad bhai", "insignificant/thanks", "hinglish"),
    ("theek hai", "insignificant/acknowledgement", "hinglish"),
    ("kaise ho", "insignificant/small_talk", "hinglish"),
    ("product toota hua aaya, return karna hai", "significant/order/return", "hinglish"),
    ("bill chahiye mujhe", "significant/billing/invoice", "hinglish"),
    # short
    ("refund?", "significant/order/return", "short"),
    ("invoice", "significant/billing/invoice", "short"),
    ("tracking", "significant/order/status", "short"),
    ("login issue", "significant/account", "short"),
    ("declined", "significant/billing/payment_failed", "short"),
    ("cancel", "significant/order/cancel", "short"),
    ("manager", "significant/complaint", "short"),
    ("crash", "significant/technical", "short"),
    ("k thx", "insignificant/thanks", "short"),
    # indirect: no usual keywords
    (
        "the money left my account two times but I only bought one thing",
        "significant/billing/double_charge",
        "indirect",
    ),
    ("I've been staring at an empty doorstep for a week", "significant/order/status", "indirect"),
    ("the screen just goes black whenever I open it", "significant/technical", "indirect"),
    (
        "the thing I bought doesn't work, I want my money back",
        "significant/order/return",
        "indirect",
    ),
    ("I don't remember the code to get in", "significant/account", "indirect"),
    ("my accountant needs paperwork for what I bought", "significant/billing/invoice", "indirect"),
    (
        "the bank keeps saying no when I try to pay",
        "significant/billing/payment_failed",
        "indirect",
    ),
    (
        "I changed my mind about what I bought yesterday, it hasn't shipped",
        "significant/order/cancel",
        "indirect",
    ),
    ("is there a real person I can talk to", "significant/complaint", "indirect"),
    # borderline: significant vs insignificant
    ("are you able to help me with something?", "insignificant/small_talk", "borderline"),
    ("I have a question", "insignificant/small_talk", "borderline"),
    ("hello? anyone? it's urgent", "insignificant/greeting", "borderline"),
    ("nevermind, I figured it out", "insignificant/acknowledgement", "borderline"),
    ("ok but this is the 3rd time I'm asking", "significant/complaint", "borderline"),
]


def _lines(block: str) -> list[str]:
    return [line.strip() for line in block.strip().splitlines() if line.strip()]


def build() -> tuple[list[Example], list[Example]]:
    train: list[Example] = []
    for leaf, block in TRAIN.items():
        lines = _lines(block)
        assert len(lines) == TRAIN_PER_LEAF, f"train {leaf}: {len(lines)} != {TRAIN_PER_LEAF}"
        train += [Example(text=t, path=leaf.split("/")) for t in lines]

    test: list[Example] = []
    for leaf, block in TEST.items():
        lines = _lines(block)
        assert len(lines) == TEST_PER_LEAF, f"test {leaf}: {len(lines)} != {TEST_PER_LEAF}"
        test += [Example(text=t, path=leaf.split("/")) for t in lines]
    test += [Example(text=t, path=leaf.split("/"), tags=["hard", tag]) for t, leaf, tag in HARD]

    # Validates every path against the tree.
    Project(**TREE, examples=train, test_set=test)
    return train, test


def main() -> None:
    train, test = build()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "tree.json").write_text(json.dumps(TREE, indent=2) + "\n", encoding="utf-8")
    dump_jsonl(train, OUT / "train.jsonl")
    dump_jsonl(test, OUT / "test.jsonl")
    print(f"wrote {len(train)} train / {len(test)} test examples to {OUT}")


if __name__ == "__main__":
    main()
