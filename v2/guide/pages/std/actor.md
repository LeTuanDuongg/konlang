# std/actor
> Objects that only their own messages change, on several threads.

```kon
import "std/actor.kon" as actor
import "std/supervisor.kon" as sup

actor Account {
    gold: u64

    on Deposit(amount: u64) { self.gold += amount }
    on Pay(to: actor.Address, amount: u64) {
        if amount > self.gold { return sup.Outcome.Failed }
        self.gold -= amount
        let _ = here.send(to, AccountMessage.Deposit(amount))
    }
    func restart(edit self) { self.gold = 0 }
}

func main() {
    var slots = sup.slots(actor.actors<Account, AccountMessage>(list[Account { gold: 9 }, Account { gold: 0 }]))
    let group = actor.office<AccountMessage>(2, 8)
    let _ = group.input().send(actor.at(0), AccountMessage.Pay(actor.at(1), 5))
    while group.input().waiting() > 0 {
        parallelFor(edit slots, 2, accountTurn, view group)
        let report = sup.settle(edit slots, sup.oneForOne(3, 60000, 10, 1000), 0)
    }
    for account in actor.states(sup.children(take slots)) { print(account.gold) }  //> 4 5
}
```

`actor Account` also makes the enum `AccountMessage` and the function `accountTurn`.
